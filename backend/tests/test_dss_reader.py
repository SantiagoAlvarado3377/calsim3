"""Tests for backend/dss_reader.py and the dss_catalog / dss_read_series commands.

Most tests use a fake pydsstools handle so they run on every platform. The
fixture test runs the real library against the DSS 7 fixture and its reference
JSON, and is skipped where pydsstools has no wheel (macOS, Linux arm64).
"""
import json
import os
import sys
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock

from test_service import ServiceTestCase

BACKEND_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND_DIR))

import dss_reader  # noqa: E402

FIXTURES = BACKEND_DIR.parent / "frontend" / "src" / "features" / "variableSearch" / "dss" / "fixtures"


def header(version_byte):
    return b"ZDSS" + b"\0" * 12 + version_byte + b"\0" * 7


def write_dss(directory, version_byte=b"7", name="run.dss"):
    path = os.path.join(directory, name)
    with open(path, "wb") as handle:
        handle.write(header(version_byte))
    return path


class Stamp:
    def __init__(self, moment):
        self.moment = moment

    def datetime(self):
        return self.moment

    def is_undefined(self):
        return self.moment is None


class Block:
    def __init__(self, stamps, values, nodata=None, units="TAF", data_type="PER-AVER"):
        self.stamps = stamps
        self.values = values
        self.nodata = nodata or [False] * len(values)
        self.data_units = units
        self.data_type = data_type

    @property
    def times(self):
        return (Stamp(s) for s in self.stamps)


class FakeDss:
    def __init__(self, blocks):
        self.blocks = blocks
        self.closed = False

    def search_path(self):
        return list(self.blocks)

    def read_ts(self, pathname, value_precision=None):
        assert value_precision == "double"
        block = self.blocks[pathname]
        if isinstance(block, Exception):
            raise block
        return block

    def close(self):
        self.closed = True


BLOCKS = {
    # Two D-part blocks listed out of order; one missing observation.
    "/CALSIM/S_SHSTA/STORAGE/01JAN1930/1MON/L2020A/": Block(
        [datetime(1930, 2, 1), datetime(1930, 3, 1)], [10.0, 20.0]),
    "/CALSIM/S_SHSTA/STORAGE/01JAN1920/1MON/L2020A/": Block(
        [datetime(1920, 2, 1), datetime(1920, 3, 1), datetime(1920, 4, 1)],
        [1.0, -901.0, 3.0], nodata=[False, True, False]),
    "/CALSIM/C_X/FLOW/01JAN1920/1DAY/L2020A/": Block([datetime(1920, 1, 2)], [5.0]),
    "/CALSIM/PAIRED//01JAN1920//L2020A/": Block([], []),
}


class ReaderTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.path = write_dss(self.directory.name)
        self.fake = FakeDss(BLOCKS)
        patcher = mock.patch.object(dss_reader, "_open", return_value=self.fake)
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_catalog_groups_blocks_into_one_monthly_series_with_coverage(self):
        result = dss_reader.read_catalog(self.path)
        self.assertEqual(result["version"], 7)
        self.assertEqual(result["series"], [{
            "a": "CALSIM", "b": "S_SHSTA", "c": "STORAGE", "e": "1MON", "f": "L2020A",
            "units": "TAF", "dataType": "PER-AVER",
            "startMonth": "1920-01", "endMonth": "1930-02"}])
        self.assertTrue(self.fake.closed)

    def test_period_midnight_stamps_become_month_ends_and_missing_stays_null(self):
        points = dss_reader.read_series(self.path, "calsim", "s_shsta", "storage", "1mon", "l2020a")["points"]
        self.assertEqual(points, [
            {"date": "1920-01-31", "value": 1.0},
            {"date": "1920-02-29", "value": None},
            {"date": "1920-03-31", "value": 3.0},
            {"date": "1930-01-31", "value": 10.0},
            {"date": "1930-02-28", "value": 20.0}])

    def test_instantaneous_stamps_are_not_shifted(self):
        self.assertEqual(dss_reader.observation_date(Stamp(datetime(2000, 3, 1)), "INST-VAL"), "2000-03-01")
        self.assertEqual(dss_reader.observation_date(Stamp(datetime(2000, 3, 1)), "PER-CUM"), "2000-02-29")
        self.assertEqual(dss_reader.observation_date(Stamp(datetime(2000, 3, 1, 12)), "PER-AVER"), "2000-03-01")

    def test_nonfinite_values_become_null(self):
        block = Block([datetime(2000, month, 1) for month in (2, 3, 4, 5)],
                      [1.0, float("nan"), float("inf"), 2.0])
        self.fake.blocks = {"/A/B/C/01JAN2000/1MON/F/": block}
        self.assertEqual([p["value"] for p in dss_reader.read_series(self.path, "A", "B", "C", "1MON", "F")["points"]],
                         [1.0, None, None, 2.0])

    def test_block_padding_is_not_coverage_and_is_trimmed_from_points(self):
        # pydsstools returns whole D-part windows; months outside the data are missing.
        self.fake.blocks = {
            "/A/B/C/01JAN1920/1MON/F/": Block(
                [datetime(1920, 2, 1), datetime(1920, 3, 1), datetime(1920, 4, 1)],
                [-901.0, 5.0, -901.0], nodata=[True, False, True]),
            "/A/B/C/01JAN1930/1MON/F/": Block(
                [datetime(1930, 2, 1), datetime(1930, 3, 1), datetime(1930, 4, 1)],
                [-901.0, 7.0, -901.0], nodata=[True, False, True]),
            "/A/B/C/01JAN1940/1MON/F/": Block([datetime(1940, 2, 1)], [-901.0], nodata=[True]),
            "/A/EMPTY/C/01JAN1920/1MON/F/": Block([datetime(1920, 2, 1)], [-901.0], nodata=[True]),
        }
        catalog = dss_reader.read_catalog(self.path)["series"]
        self.assertEqual([(s["b"], s["startMonth"], s["endMonth"]) for s in catalog], [("B", "1920-02", "1930-02")])
        points = dss_reader.read_series(self.path, "A", "B", "C", "1MON", "F")["points"]
        self.assertEqual(points[0], {"date": "1920-02-29", "value": 5.0})
        self.assertEqual(points[-1], {"date": "1930-02-28", "value": 7.0})
        self.assertEqual([p["value"] for p in points[1:-1]], [None, None])
        self.assertEqual(dss_reader.read_series(self.path, "A", "EMPTY", "C", "1MON", "F"), {"points": []})

    def test_unknown_series_has_no_points(self):
        self.assertEqual(dss_reader.read_series(self.path, "A", "B", "C", "1MON", "F"), {"points": []})

    def test_unreadable_blocks_do_not_hide_readable_series_or_observations(self):
        self.fake.blocks = {
            **BLOCKS,
            "/CALSIM/S_SHSTA/STORAGE/01JAN1940/1MON/L2020A/": OSError("unreadable block"),
            "/A/BAD/C/01JAN1920/1MON/F/": OSError("unreadable series"),
        }
        catalog = dss_reader.read_catalog(self.path)
        self.assertEqual(catalog["skippedBlocks"], 2)
        self.assertEqual([(s["b"], s["endMonth"]) for s in catalog["series"]], [("S_SHSTA", "1930-02")])
        result = dss_reader.read_series(self.path, "CALSIM", "S_SHSTA", "STORAGE", "1MON", "L2020A")
        self.assertEqual(result["skippedBlocks"], 1)
        self.assertEqual(result["points"][-1], {"date": "1930-02-28", "value": 20.0})
        with self.assertRaises(dss_reader.DssReadError):
            dss_reader.read_series(self.path, "A", "BAD", "C", "1MON", "F")


class OpenErrorTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)

    def error(self, call, *args):
        with self.assertRaises(dss_reader.DssReadError) as caught:
            call(*args)
        return caught.exception

    def test_not_dss(self):
        path = os.path.join(self.directory.name, "x.dss")
        Path(path).write_text("hello")
        self.assertEqual(self.error(dss_reader.read_catalog, path).code, "not_dss")

    def test_missing_file(self):
        path = os.path.join(self.directory.name, "gone.dss")
        self.assertEqual(self.error(dss_reader.read_catalog, path).code, "file_not_found")

    def test_unknown_version(self):
        path = write_dss(self.directory.name, b"8")
        self.assertEqual(self.error(dss_reader.read_catalog, path).code, "unsupported_version")

    def test_dss6_off_windows_is_actionable_and_never_opens_the_library(self):
        path = write_dss(self.directory.name, b"6")
        with mock.patch.object(dss_reader.sys, "platform", "darwin"), \
                mock.patch.object(dss_reader, "_open") as opener:
            error = self.error(dss_reader.read_catalog, path)
        self.assertEqual(error.code, "dss6_unsupported_platform")
        self.assertIn("Windows", error.message)
        opener.assert_not_called()

    def test_dss6_on_windows_is_opened(self):
        path = write_dss(self.directory.name, b"6")
        fake = FakeDss({})
        with mock.patch.object(dss_reader.sys, "platform", "win32"), \
                mock.patch.object(dss_reader, "_open", return_value=fake) as opener:
            self.assertEqual(dss_reader.read_catalog(path), {"version": 6, "series": []})
        opener.assert_called_once_with(path, 6)

    def test_missing_library_names_the_install_step_on_windows_only(self):
        path = write_dss(self.directory.name, b"7")
        with mock.patch.dict(sys.modules, {"pydsstools": None, "pydsstools.heclib": None,
                                           "pydsstools.heclib.dss": None}):
            with mock.patch.object(dss_reader.sys, "platform", "win32"):
                windows = self.error(dss_reader.read_catalog, path)
            with mock.patch.object(dss_reader.sys, "platform", "darwin"):
                mac = self.error(dss_reader.read_catalog, path)
        self.assertEqual(windows.code, "dss_library_unavailable")
        self.assertIn("pip install pydsstools==3.1.0", windows.message)
        self.assertIn("Windows", mac.message)


class ServiceCommandTests(ServiceTestCase):
    def setUp(self):
        super().setUp()
        self.path = write_dss(self.data_dir)

    def test_catalog_and_series_commands(self):
        with mock.patch.object(dss_reader, "_open", return_value=FakeDss(BLOCKS)):
            catalog = self.call("dss_catalog", {"path": self.path})["result"]
            series = self.call("dss_read_series", {
                "path": self.path, "a": "CALSIM", "b": "S_SHSTA", "c": "STORAGE", "e": "1MON", "f": "L2020A"})["result"]
        self.assertEqual(catalog["series"][0]["b"], "S_SHSTA")
        self.assertEqual(series["points"][1], {"date": "1920-02-29", "value": None})
        json.dumps(series, allow_nan=False)

    def test_reader_errors_keep_their_code_and_message(self):
        # A synthetic header is sufficient for the platform rejection. Never
        # send this truncated fixture to the native DSS library.
        with mock.patch.object(dss_reader.sys, "platform", "linux"):
            reply = self.call("dss_catalog", {"path": write_dss(self.data_dir, b"6", "six.dss")})
        self.assertEqual(reply["error"]["code"], "dss6_unsupported_platform")
        self.assertIn("Windows", reply["error"]["message"])

    def test_import_catalog_command_uses_the_shared_reader(self):
        expected = {"dssVersion": 7, "series": [], "skippedBlocks": 0}
        with mock.patch.object(dss_reader, "read_import_catalog", return_value=expected) as reader:
            reply = self.call("read_catalog", {"path": self.path})
        self.assertEqual(reply["result"], expected)
        reader.assert_called_once_with(str(self.path))
        self.assertEqual(self.call("read_catalog", {"path": "run.dss"})["error"]["code"], "invalid_args")

    def test_rejects_relative_or_non_dss_paths_and_bad_series_parts(self):
        for args in ({}, {"path": "run.dss"}, {"path": str(self.data_dir / "calsim.db")}):
            self.assertEqual(self.call("dss_catalog", args)["error"]["code"], "invalid_args")
        reply = self.call("dss_read_series", {"path": self.path, "a": "A"})
        self.assertEqual(reply["error"]["code"], "invalid_args")


def pydsstools_available():
    try:
        from pydsstools.heclib.dss import HecDss  # noqa: F401
        return True
    except Exception:  # noqa: BLE001
        return False


@unittest.skipUnless(pydsstools_available(), "pydsstools 3.1.0 is not installed (Windows x64 / Linux x86_64 only)")
class FixtureTests(unittest.TestCase):
    """Real pydsstools against the DSS 7 fixture and the reference JSON."""

    @classmethod
    def setUpClass(cls):
        cls.path = str(FIXTURES / "calsim_sample.dss")
        cls.reference = json.loads((FIXTURES / "calsim_sample.json").read_text())["series"]
        cls.catalog = dss_reader.read_catalog(cls.path)

    def test_catalog_matches_reference(self):
        self.assertEqual(self.catalog["version"], 7)
        monthly = [s for s in self.reference if s["regular"] and s["e"].upper().startswith("1MON")]
        ours = {(s["a"], s["b"], s["c"], s["e"].upper(), s["f"]): s for s in self.catalog["series"]}
        self.assertEqual(len(ours), len(monthly))
        for ref in monthly:
            got = ours[(ref["a"], ref["b"], ref["c"], ref["e"].upper(), ref["f"])]
            self.assertEqual(
                (got["units"], got["dataType"], got["startMonth"], got["endMonth"]),
                (ref["units"], ref["dataType"], ref["startMonth"], ref["endMonth"]))

    def test_observations_match_reference_dates_and_values(self):
        for ref in self.reference:
            if not (ref["regular"] and ref["e"].upper().startswith("1MON")):
                continue
            points = dss_reader.read_series(self.path, ref["a"], ref["b"], ref["c"], ref["e"], ref["f"])["points"]
            present = [p for p in points if p["value"] is not None]
            self.assertEqual(len(present), len(ref["points"]), ref["b"])
            for got, want in zip(present, ref["points"]):
                self.assertEqual(got["date"], want["date"])
                self.assertAlmostEqual(got["value"], want["value"], places=3)

    def test_import_catalog_includes_regular_and_irregular_series(self):
        catalog = dss_reader.read_import_catalog(self.path)
        self.assertEqual(catalog["dssVersion"], 7)
        self.assertEqual(catalog["skippedBlocks"], 0)
        series = {(item["partB"], item["partC"]): item for item in catalog["series"]}
        self.assertEqual(set(series), {(item["b"], item["c"]) for item in self.reference})
        storage = series[("S_SHSTA", "STORAGE")]
        self.assertEqual(
            (storage["startDate"], storage["endDate"], storage["valueCount"], storage["units"]),
            ("1921-10-31", "1951-09-30", 360, "TAF"),
        )
        gage = series[("GAGE_KESWICK", "FLOW-GAGE")]
        self.assertEqual((gage["partE"], gage["valueCount"]), ("IR-Year", 3))
        for item in series.values():
            self.assertEqual(item["pathname"].split("/")[4], "")


if __name__ == "__main__":
    unittest.main()
