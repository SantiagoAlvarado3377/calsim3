"""Tests for backend/dss_reader.py and the read_catalog command (SCRUM-220).

Needs hecdss (py -3 -m pip install -r backend/requirements.txt). Without it
these tests are SKIPPED, not failed, so the rest of the suite still runs on a
Mac, where hecdss can't be installed.

Run from the REPO ROOT:
    py -3 -m unittest discover backend/tests -v

The fixture is the same calsim_sample.dss the JS reader tests use, and
calsim_sample.json holds what HEC's own library found in it. Comparing against
that JSON (instead of numbers typed into this file) means both readers are
checked against one shared answer key.
"""

import hashlib
import json
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = BACKEND_DIR.parent
sys.path.insert(0, str(BACKEND_DIR))

import dss_reader  # noqa: E402
import service  # noqa: E402

FIXTURES = REPO_ROOT / "frontend" / "src" / "features" / "variableSearch" / "dss" / "fixtures"
SAMPLE_DSS = FIXTURES / "calsim_sample.dss"
EXPECTED = json.loads((FIXTURES / "calsim_sample.json").read_text(encoding="utf-8"))

try:
    dss_reader.load_library()
    HAVE_HECDSS = True
except dss_reader.DssReadError:
    HAVE_HECDSS = False

needs_hecdss = unittest.skipUnless(HAVE_HECDSS, "hecdss is not installed (pip install -r backend/requirements.txt)")


def sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


@needs_hecdss
class TestReadCatalog(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        # Read once for the whole class: every test below inspects the same result.
        cls.catalog = dss_reader.read_catalog(SAMPLE_DSS)
        cls.series = cls.catalog["series"]
        cls.by_key = {(s["partB"], s["partC"]): s for s in cls.series}

    def test_eight_time_series_across_seven_variables(self):
        # The story's acceptance criterion.
        self.assertEqual(len(self.series), 8)
        self.assertEqual(len({s["partB"] for s in self.series}), 7)

    def test_text_and_paired_data_are_excluded(self):
        parts_c = {s["partC"] for s in self.series}
        self.assertNotIn("NOTES", parts_c)          # README/NOTES text record
        self.assertNotIn("STORAGE-AREA", parts_c)   # S_SHSTA paired-data curve

    def test_irregular_series_is_included(self):
        gage = self.by_key[("GAGE_KESWICK", "FLOW-GAGE")]
        self.assertEqual((gage["partE"], gage["valueCount"]), ("IR-Year", 3))

    def test_shasta_storage_matches_expected(self):
        shasta = self.by_key[("S_SHSTA", "STORAGE")]
        self.assertEqual(shasta, {
            "pathname": "/CALSIM/S_SHSTA/STORAGE//1Month/L2020A/",
            "partA": "CALSIM", "partB": "S_SHSTA", "partC": "STORAGE",
            "partE": "1Month", "partF": "L2020A",
            "units": "TAF", "dataType": "PER-AVER",
            # 31 Oct 1921 24:00 is October's value -> 1921-10-31, not 1921-11-01.
            "startDate": "1921-10-31", "endDate": "1951-09-30",
            "valueCount": 360,
        })

    def test_every_series_matches_the_shared_answer_key(self):
        # Same fields, same months as calsim_sample.json, for all 8 series.
        expected = {(e["b"], e["c"]): e for e in EXPECTED["series"]}
        self.assertEqual(set(expected), set(self.by_key))
        for key, e in expected.items():
            with self.subTest(series=key):
                s = self.by_key[key]
                self.assertEqual((s["partA"], s["partE"], s["partF"]), (e["a"], e["e"], e["f"]))
                self.assertEqual((s["units"], s["dataType"]), (e["units"], e["dataType"]))
                # The JSON stores months ('1921-10'); ours are dates. The month must agree,
                # which proves the 24:00 conversion (otherwise everything is one month late).
                self.assertEqual(s["startDate"][:7], e["startMonth"])
                self.assertEqual(s["endDate"][:7], e["endMonth"])

    def test_pathnames_have_an_empty_d_part(self):
        for s in self.series:
            with self.subTest(pathname=s["pathname"]):
                parts = s["pathname"].split("/")   # ['', A, B, C, D, E, F, '']
                self.assertEqual(len(parts), 8)
                self.assertEqual(parts[4], "")

    def test_dss_version_is_detected(self):
        self.assertEqual(self.catalog["dssVersion"], 7)

    def test_result_is_sorted_and_json_ready(self):
        pathnames = [s["pathname"] for s in self.series]
        self.assertEqual(pathnames, sorted(pathnames))
        json.dumps(self.catalog)  # raises if any numpy/datetime value slipped through

    def test_reading_does_not_change_the_file(self):
        before = sha256(SAMPLE_DSS)
        dss_reader.read_catalog(SAMPLE_DSS)
        self.assertEqual(sha256(SAMPLE_DSS), before)


class TestToIsoDate(unittest.TestCase):
    """The 24:00 rule on its own (no hecdss needed)."""

    def test_midnight_means_end_of_previous_day(self):
        from datetime import datetime
        self.assertEqual(dss_reader._to_iso_date(datetime(1921, 11, 1)), "1921-10-31")
        self.assertEqual(dss_reader._to_iso_date(datetime(1924, 3, 1)), "1924-02-29")  # leap year
        self.assertEqual(dss_reader._to_iso_date(datetime(1922, 1, 1)), "1921-12-31")  # year boundary

    def test_other_times_keep_their_date(self):
        from datetime import datetime
        self.assertEqual(dss_reader._to_iso_date(datetime(1921, 12, 20, 8, 0)), "1921-12-20")


class TestFileErrors(unittest.TestCase):
    """Each error code. These checks run before hecdss, so most don't need it."""

    def setUp(self):
        self.folder = Path(tempfile.mkdtemp(prefix="calsim-dss-"))

    def tearDown(self):
        shutil.rmtree(self.folder, ignore_errors=True)

    def assertReadError(self, path, code):
        with self.assertRaises(dss_reader.DssReadError) as caught:
            dss_reader.read_catalog(path)
        self.assertEqual(caught.exception.code, code)
        self.assertEqual(caught.exception.message, dss_reader.ERROR_MESSAGES[code])

    def test_missing_file_and_nothing_is_created(self):
        missing = self.folder / "moved_away.dss"
        self.assertReadError(missing, "file_not_found")
        # hecdss would have CREATED this file; our check must stop that.
        self.assertFalse(missing.exists())

    def test_folder_is_not_a_file(self):
        self.assertReadError(self.folder, "file_not_found")

    def test_wrong_extension(self):
        notes = self.folder / "notes.txt"
        notes.write_text("hello", encoding="utf-8")
        self.assertReadError(notes, "not_dss_file")

    def test_garbage_named_dss(self):
        fake = self.folder / "fake.dss"
        fake.write_bytes(b"this is not a DSS file at all" * 50)
        self.assertReadError(fake, "unreadable_file")

    def test_empty_file_is_rejected_and_left_empty(self):
        empty = self.folder / "empty.dss"
        empty.write_bytes(b"")
        self.assertReadError(empty, "unreadable_file")
        self.assertEqual(empty.stat().st_size, 0)  # hecdss would have filled it

    @needs_hecdss
    def test_damaged_dss_body(self):
        # Right header, broken insides: passes our check, hecdss must refuse it.
        damaged = self.folder / "damaged.dss"
        damaged.write_bytes(SAMPLE_DSS.read_bytes()[:64] + b"\x00" * 4096)
        with self.assertLogs("dss_reader", level="WARNING"):
            self.assertReadError(damaged, "unreadable_file")

    @needs_hecdss
    def test_dss6_file_is_unreadable(self):
        # hecdss has no DSS 6 writer, so patch the version byte like make_fixtures.py does.
        data = bytearray(SAMPLE_DSS.read_bytes())
        data[16:17] = b"6"
        old = self.folder / "old_v6.dss"
        old.write_bytes(bytes(data))
        with self.assertLogs("dss_reader", level="WARNING"):
            self.assertReadError(old, "unreadable_file")

    def test_upper_case_extension_is_fine(self):
        # Windows users have files like BASELINE.DSS. Garbage inside, so we
        # expect unreadable_file (not not_dss_file): the extension passed.
        upper = self.folder / "BASELINE.DSS"
        upper.write_bytes(b"nope")
        self.assertReadError(upper, "unreadable_file")


class TestReadCatalogCommand(unittest.TestCase):
    """The read_catalog command in service.py, through handle_request."""

    def setUp(self):
        self.ctx = service.Context(connection=None, db_path=":memory:")  # command doesn't use the DB

    def call(self, args):
        return service.handle_request({"id": 9, "command": "read_catalog", "args": args}, self.ctx)

    @needs_hecdss
    def test_success(self):
        reply = self.call({"path": str(SAMPLE_DSS)})
        self.assertTrue(reply["ok"])
        self.assertEqual(len(reply["result"]["series"]), 8)

    def test_file_error_becomes_command_error(self):
        reply = self.call({"path": str(REPO_ROOT / "no_such_run.dss")})
        self.assertEqual(reply["error"], {
            "code": "file_not_found",
            "message": dss_reader.ERROR_MESSAGES["file_not_found"],
        })

    def test_path_is_required(self):
        for args in ({}, {"path": ""}, {"path": "   "}, {"path": 42}):
            with self.subTest(args=args):
                self.assertEqual(self.call(args)["error"]["code"], "invalid_args")


if __name__ == "__main__":
    unittest.main()
