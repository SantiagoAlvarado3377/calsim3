#!/usr/bin/env python3
"""Standalone pydsstools validation for HEC-DSS 6 and 7 files (SCRUM importer spike).

Read-only. Does not import anything from this repository, writes nothing next to the
DSS files, and only needs `pip install pydsstools==3.1.0`. Run it on Windows against
the real client files (see README.md). It prints a summary and writes a JSON report.

    py -3 validate_dss.py FILE.dss [FILE2.dss ...] [--sample 25] [--report out.json]
    py -3 validate_dss.py calsim_sample.dss --reference calsim_sample.json   # DSS 7 fixture
"""
import argparse
import calendar
import collections
import hashlib
import json
import platform
import random
import sys
import time
from datetime import timedelta
from pathlib import Path

PYDSSTOOLS_VERSION = "3.1.0"
MONTHLY = {"1MON", "1MONTH"}
VALUE_SENTINELS = (-901.0, -902.0)  # DSS "missing" markers; the nodata mask is authoritative


def file_header_version(path):
    """DSS version from the file header (byte 16), without any DSS library."""
    with open(path, "rb") as handle:
        head = handle.read(24)
    if head[:4] != b"ZDSS":
        return None
    return {ord("6"): 6, ord("7"): 7}.get(head[16])


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def import_pydsstools():
    try:
        from pydsstools.heclib.dss import HecDss
        return HecDss
    except Exception as error:  # noqa: BLE001 - report any import failure actionably
        sys.exit(
            "pydsstools could not be imported (%s: %s).\n"
            "Install it with:  py -3 -m pip install pydsstools==%s\n"
            "Supported: Windows x64 and Linux x86_64, CPython 3.9-3.13. There is no macOS wheel."
            % (type(error).__name__, error, PYDSSTOOLS_VERSION)
        )


def open_readonly(HecDss, path):
    try:
        return HecDss.Open(str(path), mode="r"), None
    except Exception as error:  # noqa: BLE001
        text = str(error)
        if "DSS6 not supported" in text:
            return None, (
                "This platform cannot read DSS 6 files with pydsstools (%s). "
                "Run on Windows, or convert the file to DSS 7." % text
            )
        return None, "%s: %s" % (type(error).__name__, text)


def condense(paths):
    series = collections.defaultdict(list)
    for pathname in paths:
        parts = pathname.split("/")
        series[(parts[1], parts[2], parts[3], parts[5], parts[6])].append(pathname)
    return series


def canonical_pathname(key):
    a, b, c, e, f = key
    return "/%s/%s/%s//%s/%s/" % (a, b, c, e, f)


def is_month_end(day):
    return day.day == calendar.monthrange(day.year, day.month)[1]


def read_series(dss, block_paths):
    """All observations of one series: [(HecTime, value|None)], units, data type."""
    rows, units, data_type = [], "", ""
    for pathname in sorted(block_paths):
        tsc = dss.read_ts(pathname, value_precision="double")
        units = units or (tsc.data_units or "")
        data_type = data_type or (tsc.data_type or "")
        for stamp, value, missing in zip(list(tsc.times), tsc.values, tsc.nodata):
            if stamp.is_undefined():
                continue
            if missing or float(value) in VALUE_SENTINELS:
                rows.append((stamp, None))
            else:
                rows.append((stamp, float(value)))
    return rows, units, data_type


def date_candidates(stamp):
    """The two interpretations being validated for a timestamp.

    plain:   the calendar date of the timestamp as returned.
    shifted: DSS 24:00 convention, a 00:00 timestamp closes the previous day.
    """
    moment = stamp.datetime()
    plain = moment.date()
    at_midnight = moment.hour == 0 and moment.minute == 0 and moment.second == 0
    shifted = (moment - timedelta(minutes=1)).date() if at_midnight else plain
    return plain, shifted, at_midnight


def validate_file(HecDss, path, sample_size, seed):
    report = {"file": str(path), "bytes": Path(path).stat().st_size, "ok": False}
    report["header_version"] = file_header_version(path)
    started = time.perf_counter()
    dss, error = open_readonly(HecDss, path)
    if error:
        report["error"] = error
        return report
    report["open_seconds"] = round(time.perf_counter() - started, 3)
    report["library_version"] = getattr(dss, "version", None)
    report["version_matches_header"] = report["library_version"] == report["header_version"]

    started = time.perf_counter()
    paths = dss.search_path()
    catalog_seconds = time.perf_counter() - started
    series = condense(paths)
    interval_counts = collections.Counter(key[3] for key in series)
    monthly = [key for key in series if key[3].upper() in MONTHLY]
    non_time_series = [key for key in series if not key[3].strip()]  # paired data, text, grids
    report["catalog"] = {
        "non_time_series": len(non_time_series),
        "records": len(paths),
        "series": len(series),
        "monthly_series": len(monthly),
        "seconds": round(catalog_seconds, 2),
        "interval_counts": dict(interval_counts.most_common(10)),
    }

    rng = random.Random(seed)
    monthly_set = set(monthly)
    others = [key for key in series if key not in monthly_set and key[3].strip()]
    sample = rng.sample(monthly, min(sample_size, len(monthly)))
    sample += rng.sample(others, min(10, len(others)))

    by_type = collections.defaultdict(lambda: collections.Counter())
    examples = {}
    units_seen = collections.Counter()
    monthly_seconds, monthly_read = 0.0, 0
    failures = []
    for key in sample:
        began = time.perf_counter()
        try:
            rows, units, data_type = read_series(dss, series[key])
        except Exception as error:  # noqa: BLE001
            failures.append({"series": canonical_pathname(key), "error": "%s: %s" % (type(error).__name__, error)})
            continue
        elapsed = time.perf_counter() - began
        is_monthly = key in monthly_set
        if is_monthly:
            monthly_seconds += elapsed
            monthly_read += 1
        units_seen[units] += 1
        label = "%s %s" % (data_type or "?", "monthly" if is_monthly else key[3])
        counter = by_type[label]
        counter["series"] += 1
        valid = [(stamp, value) for stamp, value in rows if value is not None]
        counter["points"] += len(rows)
        counter["missing"] += len(rows) - len(valid)
        for stamp, _ in rows:
            plain, shifted, at_midnight = date_candidates(stamp)
            counter["at_midnight"] += at_midnight
            if is_monthly:
                counter["plain_is_month_end"] += is_month_end(plain)
                counter["shifted_is_month_end"] += is_month_end(shifted)
        if valid and label not in examples:
            first = valid[0][0]
            plain, shifted, _ = date_candidates(first)
            examples[label] = {
                "series": canonical_pathname(key),
                "units": units,
                "raw_first_timestamp": first.text() if hasattr(first, "text") else str(first),
                "plain_date": plain.isoformat(),
                "shifted_date": shifted.isoformat(),
                "first_valid_value": valid[0][1],
                "last_valid_timestamp_shifted": date_candidates(valid[-1][0])[1].isoformat(),
            }

    if monthly_read:
        per_series = monthly_seconds / monthly_read
        report["observation_read"] = {
            "monthly_series_sampled": monthly_read,
            "ms_per_series": round(per_series * 1000, 1),
            "estimated_full_monthly_seconds": round(per_series * len(monthly)),
        }
    report["units_sampled"] = dict(units_seen.most_common(8))
    report["timestamp_check"] = {label: dict(counter) for label, counter in by_type.items()}
    report["timestamp_examples"] = examples
    report["read_failures"] = failures
    report["ok"] = bool(report["version_matches_header"]) and not failures and len(series) > 0
    dss.close()
    return report


def compare_reference(HecDss, path, reference_path):
    """Compare monthly series with the DSS 7 fixture reference JSON (frontend/.../calsim_sample.json)."""
    dss, error = open_readonly(HecDss, path)
    if error:
        return {"ok": False, "error": error}
    series = condense(dss.search_path())
    expected = json.loads(Path(reference_path).read_text())["series"]
    result = {"compared": 0, "mismatches": []}
    for item in expected:
        if item["e"].upper() not in MONTHLY:
            continue
        key = (item["a"], item["b"], item["c"], item["e"], item["f"])
        rows, units, _ = read_series(dss, series.get(key, []))
        actual = [(date_candidates(stamp)[1].isoformat(), value) for stamp, value in rows if value is not None]
        wanted = [(point["date"], point["value"]) for point in item["points"]]
        same = len(actual) == len(wanted) and units == item["units"] and all(
            a[0] == w[0] and abs(a[1] - w[1]) <= 1e-3 * max(1.0, abs(w[1])) for a, w in zip(actual, wanted)
        )
        result["compared"] += 1
        if not same:
            result["mismatches"].append(canonical_pathname(key))
    result["ok"] = result["compared"] > 0 and not result["mismatches"]
    dss.close()
    return result


def print_summary(report):
    print("\n=== %s (%.1f MB)" % (report["file"], report["bytes"] / 1e6))
    if "error" in report:
        print("  FAILED to open:", report["error"])
        return
    print("  header version %s | pydsstools version %s | match: %s" % (
        report["header_version"], report["library_version"], report["version_matches_header"]))
    catalog = report["catalog"]
    print("  catalog: %d records -> %d series (%d monthly, %d non-time-series) in %.2fs; open %.3fs" % (
        catalog["records"], catalog["series"], catalog["monthly_series"], catalog["non_time_series"],
        catalog["seconds"], report["open_seconds"]))
    print("  intervals:", catalog["interval_counts"])
    if "observation_read" in report:
        read = report["observation_read"]
        print("  reads: %d monthly series, %.1f ms/series, est. full monthly import %ss" % (
            read["monthly_series_sampled"], read["ms_per_series"], read["estimated_full_monthly_seconds"]))
    print("  units sampled:", report["units_sampled"])
    print("  timestamp check (per data type):")
    for label, counts in report["timestamp_check"].items():
        print("    %-24s %s" % (label, counts))
    for label, example in report["timestamp_examples"].items():
        print("    example %-18s raw=%s plain=%s shifted=%s" % (
            label, example["raw_first_timestamp"], example["plain_date"], example["shifted_date"]))
    for failure in report["read_failures"]:
        print("  READ FAILURE:", failure)
    print("  RESULT:", "PASS" if report["ok"] else "FAIL")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("files", nargs="+", type=Path)
    parser.add_argument("--sample", type=int, default=25, help="monthly series to read per file (default 25)")
    parser.add_argument("--seed", type=int, default=1)
    parser.add_argument("--report", type=Path, default=Path("dss-validation-report.json"))
    parser.add_argument("--reference", type=Path, help="calsim_sample.json to compare a DSS 7 fixture against")
    parser.add_argument("--no-hash", action="store_true", help="skip SHA-256 before/after (faster)")
    args = parser.parse_args()

    HecDss = import_pydsstools()
    import pydsstools
    environment = {
        "platform": platform.platform(), "machine": platform.machine(),
        "python": sys.version.split()[0], "pydsstools": getattr(pydsstools, "__version__", "?"),
    }
    print("Environment:", environment)
    if environment["pydsstools"] != PYDSSTOOLS_VERSION:
        print("WARNING: validated against pydsstools %s, found %s" % (PYDSSTOOLS_VERSION, environment["pydsstools"]))

    reports, all_ok = [], True
    for path in args.files:
        if not path.is_file():
            print("Missing file:", path)
            all_ok = False
            continue
        before = None if args.no_hash else sha256(path)
        report = validate_file(HecDss, path, args.sample, args.seed)
        if args.reference:
            report["reference_comparison"] = compare_reference(HecDss, path, args.reference)
            report["ok"] = report["ok"] and report["reference_comparison"]["ok"]
        if before:
            report["sha256"] = before
            report["file_unchanged"] = sha256(path) == before
            report["ok"] = report["ok"] and report["file_unchanged"]
        print_summary(report)
        if "reference_comparison" in report:
            print("  reference comparison:", report["reference_comparison"])
        reports.append(report)
        all_ok = all_ok and report["ok"]

    args.report.write_text(json.dumps({"environment": environment, "files": reports}, indent=2, default=str))
    print("\nReport written to", args.report.resolve())
    sys.exit(0 if all_ok else 1)


if __name__ == "__main__":
    main()
