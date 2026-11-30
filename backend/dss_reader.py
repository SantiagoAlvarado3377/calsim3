"""Read-only HEC-DSS 6/7 reader built on pydsstools (SCRUM Compare Runs).

Opens a DSS file, lists its monthly time series and reads their observations.
It never writes to the file and never touches the SQLite database; the service
(service.py) exposes it as the `dss_catalog` and `dss_read_series` commands.

pydsstools is imported lazily so the rest of the service works on platforms
without a wheel (macOS, Linux arm64). It reads DSS 6 on Windows only; on other
platforms only DSS 7 opens, and every failure is reported as a DssReadError with
a code React can act on and a message a person can read.
"""

import collections
import math
import re
import sys
from datetime import timedelta

PYDSSTOOLS_VERSION = "3.1.0"
MONTHLY_INTERVAL = re.compile(r"^1(?:MON|MONTH)$", re.IGNORECASE)
# DSS marks missing values with these sentinels; pydsstools' nodata mask is
# authoritative, the sentinels are a safety net.
MISSING_SENTINELS = (-901.0, -902.0)
_MONTHS = {name: number for number, name in enumerate(
    ("JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"), start=1)}


class DssReadError(Exception):
    """An expected failure: `code` is for programs, `message` is for people."""

    def __init__(self, code, message):
        super().__init__(message)
        self.code = code
        self.message = message


def header_version(path):
    """DSS version (6 or 7) from the file header, or None for a non-DSS file.

    Checked without any DSS library so the answer is the same on every platform.
    """
    try:
        with open(path, "rb") as handle:
            head = handle.read(24)
    except OSError:
        raise DssReadError("file_not_found", "The selected DSS file could not be opened. Choose the file again.")
    if head[:4] != b"ZDSS":
        return None
    if len(head) < 17:
        raise DssReadError("corrupt", "The DSS file header is incomplete. Export the file again and retry.")
    return {ord("6"): 6, ord("7"): 7}.get(head[16], 0)


def _open(path, version):
    """Open `path` read-only with pydsstools. Replaced by a fake in unit tests."""
    try:
        from pydsstools.heclib.dss import HecDss
    except Exception as error:  # noqa: BLE001 - any import failure means no usable library
        if sys.platform == "win32":
            hint = (
                f"Install it with: py -3.12 -m pip install pydsstools=={PYDSSTOOLS_VERSION}. "
                "Set CALSIM_PYTHON to that Python 3.12 executable before launching the app."
            )
        else:
            hint = (
                f"pydsstools {PYDSSTOOLS_VERSION} only ships for Windows x64 and Linux x86_64 "
                "(Python 3.9-3.13). Run CalSim 3 Copilot on Windows to compare DSS files."
            )
        raise DssReadError("dss_library_unavailable", f"The DSS reader (pydsstools) is not available: {error}. {hint}")
    try:
        return HecDss.Open(str(path), mode="r")
    except Exception as error:  # noqa: BLE001
        if "DSS6 not supported" in str(error):
            raise _dss6_platform_error()
        raise DssReadError("corrupt", "This DSS file could not be read. It may be damaged; export it again and retry.")


def _dss6_platform_error():
    return DssReadError(
        "dss6_unsupported_platform",
        "This computer cannot read DSS 6 files. Open them on Windows, or convert the file to DSS 7 "
        "(for example with HEC-DSSVue) and select it again.",
    )


def open_dss(path):
    """Validate the header, then open the file. Returns an open pydsstools handle."""
    version = header_version(path)
    if version is None:
        raise DssReadError("not_dss", "This file is not a HEC-DSS file. Choose a .dss file.")
    if version == 0:
        raise DssReadError("unsupported_version", "This DSS file version is not supported. Only DSS 6 and DSS 7 are.")
    if version == 6 and sys.platform != "win32":
        raise _dss6_platform_error()
    return _open(path, version), version


def split_pathname(pathname):
    """('A','B','C','D','E','F') from '/A/B/C/D/E/F/', or None if malformed."""
    parts = pathname.split("/")
    if len(parts) != 8 or parts[0] or parts[7]:
        return None
    return tuple(parts[1:7])


def canonical_pathname(a, b, c, e, f):
    return f"/{a}/{b}/{c}//{e}/{f}/"


def _block_start(d_part):
    """Sortable (year, month, day) of a D-part like '01JAN1920'; unknown parts sort first."""
    match = re.match(r"^(\d{1,2})([A-Za-z]{3})(\d{4})$", d_part)
    if not match or match.group(2).upper() not in _MONTHS:
        return (0, 0, 0)
    return (int(match.group(3)), _MONTHS[match.group(2).upper()], int(match.group(1)))


def _series_blocks(pathnames, monthly_only):
    """{(A,B,C,E,F): [block pathnames in date order]} for the file's time series."""
    groups = collections.defaultdict(list)
    for pathname in pathnames:
        parts = split_pathname(pathname)
        if parts is None or not parts[4]:
            continue  # not a regular time series (paired data, text, ...)
        if monthly_only and not MONTHLY_INTERVAL.match(parts[4]):
            continue
        groups[(parts[0], parts[1], parts[2], parts[4], parts[5])].append((parts[3], pathname))
    return {key: [name for _, name in sorted(blocks, key=lambda item: _block_start(item[0]))]
            for key, blocks in groups.items()}


def observation_date(stamp, data_type):
    """The 'YYYY-MM-DD' an observation belongs to.

    Period data (PER-AVER, PER-CUM, ...) is stamped at the END of its period, so a
    midnight stamp closes the previous day (monthly values land on the month end).
    Instantaneous data (INST-VAL, INST-CUM) is a point in time and is never shifted.
    """
    moment = stamp.datetime()
    if (data_type or "").upper().startswith("PER") and (moment.hour, moment.minute, moment.second) == (0, 0, 0):
        moment -= timedelta(minutes=1)
    return moment.date().isoformat()


def _read_record(dss, pathname, *, trim_missing=False):
    try:
        if trim_missing:
            return dss.read_ts(pathname, value_precision="double", trim_missing=True)
        return dss.read_ts(pathname, value_precision="double")
    except Exception as error:  # noqa: BLE001
        raise DssReadError("corrupt", f"A time series in this DSS file could not be read ({type(error).__name__}).")


def _read_block(dss, pathname):
    record = _read_record(dss, pathname)
    units = (record.data_units or "").strip()
    data_type = (record.data_type or "").strip()
    rows = []
    for stamp, value, missing in zip(list(record.times), record.values, record.nodata):
        if stamp.is_undefined():
            continue
        number = float(value)
        rows.append((observation_date(stamp, data_type), None if missing or not math.isfinite(number) or number in MISSING_SENTINELS else number))
    return units, data_type, rows


def _present_dates(rows):
    return [date for date, value in rows if value is not None]


def read_catalog(path, monthly_only=True):
    """Monthly series of the file: [{a,b,c,e,f,units,dataType,startMonth,endMonth}].

    Each series' D-part blocks are merged. pydsstools pads every block to its full
    D-part window with missing values, so coverage is the first and last block
    observation that has a value, not the block bounds. Series with no values are left out.
    Unreadable blocks encountered while finding coverage are counted and skipped.
    """
    dss, version = open_dss(path)
    try:
        series = []
        skipped_blocks = 0
        first_error = None
        for (a, b, c, e, f), blocks in _series_blocks(dss.search_path(), monthly_only).items():
            cache = {}

            def populated_blocks(names):
                nonlocal skipped_blocks, first_error
                for name in names:
                    if name not in cache:
                        try:
                            units, data_type, rows = _read_block(dss, name)
                            cache[name] = units, data_type, _present_dates(rows)
                        except DssReadError as error:
                            skipped_blocks += 1
                            first_error = first_error or error
                            cache[name] = None
                    result = cache[name]
                    if result is not None and result[2]:
                        yield result

            first = next(populated_blocks(blocks), None)
            if first is None:
                continue
            units, data_type, first_dates = first
            _, _, last_dates = next(populated_blocks(reversed(blocks)))
            series.append({
                "a": a, "b": b, "c": c, "e": e, "f": f,
                "units": units, "dataType": data_type,
                "startMonth": first_dates[0][:7], "endMonth": last_dates[-1][:7],
            })
        if not series and first_error:
            raise first_error
        result = {"version": version, "series": series}
        if skipped_blocks:
            result["skippedBlocks"] = skipped_blocks
        return result
    finally:
        dss.close()


def read_import_catalog(path):
    """Catalog regular and irregular series in the shape used by the import workflow."""
    dss, version = open_dss(path)
    try:
        series = []
        skipped_blocks = 0
        first_error = None
        groups = _series_blocks(dss.path_dict().get("ts", []), monthly_only=False)
        for (a, b, c, e, f), blocks in sorted(groups.items()):
            dates = []
            count = 0
            units = data_type = ""
            for pathname in blocks:
                try:
                    record = _read_record(dss, pathname, trim_missing=True)
                except DssReadError as error:
                    skipped_blocks += 1
                    first_error = first_error or error
                    continue
                if not record.count:
                    continue
                block_type = (record.data_type or "").strip()
                if record.interval > 0:
                    stamps = (record.start_time, record.end_time)
                else:
                    stamps = record.times
                block_dates = [observation_date(stamp, block_type) for stamp in stamps if not stamp.is_undefined()]
                if not block_dates:
                    continue
                dates.extend((min(block_dates), max(block_dates)))
                units = units or (record.data_units or "").strip()
                data_type = data_type or block_type
                count += record.count
            if dates:
                series.append({
                    "pathname": canonical_pathname(a, b, c, e, f),
                    "partA": a, "partB": b, "partC": c, "partE": e, "partF": f,
                    "units": units, "dataType": data_type,
                    "startDate": min(dates), "endDate": max(dates), "valueCount": count,
                })
        if not series:
            if first_error:
                raise first_error
            raise DssReadError("no_time_series", "This HEC-DSS file contains no readable time series.")
        return {"dssVersion": version, "series": series, "skippedBlocks": skipped_blocks}
    finally:
        dss.close()


def read_series(path, a, b, c, e, f):
    """Every observation of one series in date order: {"points": [{date, value|None}]}.

    Missing observations inside the series are kept as value None so the month stays
    visible as a gap; the block padding before the first and after the last value is
    dropped, so the points span the catalog coverage. An unknown series returns no points.
    """
    dss, _version = open_dss(path)
    try:
        wanted = (a.upper(), b.upper(), c.upper(), e.upper(), f.upper())
        blocks = next((names for key, names in _series_blocks(dss.search_path(), False).items()
                       if tuple(part.upper() for part in key) == wanted), [])
        points = []
        skipped_blocks = 0
        first_error = None
        for pathname in blocks:
            try:
                rows = _read_block(dss, pathname)[2]
            except DssReadError as error:
                skipped_blocks += 1
                first_error = first_error or error
                continue
            points.extend({"date": date, "value": value} for date, value in rows)
        present = [index for index, point in enumerate(points) if point["value"] is not None]
        if not present and first_error:
            raise first_error
        result = {"points": points[present[0]:present[-1] + 1] if present else []}
        if skipped_blocks:
            result["skippedBlocks"] = skipped_blocks
        return result
    finally:
        dss.close()
