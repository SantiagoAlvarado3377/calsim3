"""Read the catalog of an HEC-DSS file (SCRUM-218 / SCRUM-220).

This is the ONLY file in the project that imports the DSS library (hecdss).
Everything else asks this module for plain Python dicts and lists. If the team
later switches to pydsstools, this is the one file that changes. Think of it
as a translator who is the only person in the office who speaks "DSS": the
rest of the team just reads the translation.

WHAT "CATALOG" MEANS HERE
A DSS file is a warehouse of boxes. The catalog is the inventory list: each
box's label (the pathname), what's measured (units), how often (interval),
and the first/last dates. It does NOT include the numbers inside the boxes.
read_catalog() returns exactly the fields the `series` table stores.

THREE THINGS ABOUT hecdss THAT SHAPE THIS FILE (tested on hecdss 0.1.33)
1. It opens files READ-WRITE. Give it a path that doesn't exist and it
   quietly CREATES a new 126 KB DSS file there; give it an empty file and it
   overwrites it with one. So _check_file() makes sure the path exists and
   really is a DSS file (it starts with "ZDSS") before hecdss ever sees it.
   A valid file is not modified by reading (a test checks its hash).
2. It prints dozens of status lines from C code. set_global_debug_level(0)
   turns that off. (service.py's claim_stdout() is the safety net.)
3. It stamps period data at the END of the period using DSS's "24:00"
   convention, which Python can only express as midnight of the NEXT day.
   October 1921's monthly value comes back as 1921-11-01 00:00, meaning
   "31 Oct 1921 at 24:00". _to_iso_date() turns that back into 1921-10-31,
   otherwise every page would show each run starting one month late.

Errors are raised as DssReadError(code). The messages are written for users
(the Import page shows them as they are).
"""

import logging
from datetime import timedelta
from pathlib import Path

log = logging.getLogger(__name__)

# What users see for each failure. Codes are stable (React can switch on
# them); wording can change without breaking anything.
ERROR_MESSAGES = {
    "file_not_found": "The selected file could not be found. It may have been moved or deleted.",
    "not_dss_file": "Unsupported format. Choose an HEC-DSS file with a .dss extension.",
    "unreadable_file": "This file could not be read as an HEC-DSS file. It may be damaged or use an unsupported DSS version.",
    "no_time_series": "This HEC-DSS file contains no time series to import.",
    # Not in the original ticket: the Mac teammate (and anyone who skipped
    # `pip install`) has no hecdss. The service must still start, so the
    # library is loaded lazily and its absence becomes a normal error.
    "dss_library_unavailable": "HEC-DSS files can't be read because the DSS reader isn't installed. "
                               "See backend/README.md to set it up, then restart the app.",
}

# Every DSS 6 and 7 file begins with these 4 bytes. Checking them first means
# hecdss is never handed a random file (see point 1 in the module docstring).
DSS_MAGIC = b"ZDSS"
# The version text (e.g. "7-JA") starts at byte 16. Same check heclib's
# zgetFileVersion and our JS reader (readDssCatalog.js) use.
VERSION_OFFSET = 16

# Record types we import. Paired data (curves such as storage-area tables),
# text notes and grids are not time series, so they're skipped.
TIME_SERIES_TYPES = {"RegularTimeSeries", "IrregularTimeSeries"}


class DssReadError(Exception):
    """A file problem the user can act on. `code` is one of ERROR_MESSAGES' keys."""

    def __init__(self, code):
        super().__init__(ERROR_MESSAGES[code])
        self.code = code
        self.message = ERROR_MESSAGES[code]


# =============================================================================
# Loading the library
# =============================================================================

_hecdss = None  # the HecDss class once loaded; None until the first use


def load_library():
    """Import hecdss once, silence its console output, and return the HecDss class.

    Imported here instead of at the top of the file so the service still
    starts (ping, list_runs, ...) on machines without hecdss. service.py calls
    this at startup only to log whether DSS reading will work.

    Raises DssReadError("dss_library_unavailable") if it can't be imported.
    """
    global _hecdss
    if _hecdss is None:
        try:
            from hecdss import HecDss
        except Exception as error:  # ImportError, or a missing native DLL (OSError)
            log.warning("hecdss could not be loaded: %s", error)
            raise DssReadError("dss_library_unavailable") from error
        # Must happen before the first file is opened, or hecdss prints its
        # file-stat lines (see point 2 in the module docstring).
        HecDss.set_global_debug_level(0)
        _hecdss = HecDss
    return _hecdss


# =============================================================================
# Public API
# =============================================================================

def read_catalog(path):
    """Return the time series catalog of the DSS file at `path`.

    Result:
        {
          "dssVersion": 7 | 6 | None,
          "series": [ {pathname, partA, partB, partC, partE, partF, units,
                       dataType, startDate, endDate, valueCount}, ... ]
        }

    - pathname has an EMPTY D part: '/CALSIM/S_SHSTA/STORAGE//1Month/L2020A/'.
      DSS splits a long series into date blocks (one per decade for monthly
      data); one catalog row stands for all of them.
    - startDate / endDate are ISO 'YYYY-MM-DD' (the period-end date of the
      first and last value, see _to_iso_date).
    - valueCount is the number of time steps, including missing ones.
    - Series are sorted by pathname so the result is the same every time.

    Raises DssReadError with code file_not_found, not_dss_file,
    unreadable_file, no_time_series or dss_library_unavailable.
    """
    path = Path(path)
    dss_version = _check_file(path)
    HecDss = load_library()

    try:
        dss = HecDss(str(path))
    except Exception as error:
        # hecdss raises a bare Exception("Error opening DSS file.") for a
        # damaged file or one written by a DSS version it can't read.
        log.warning("hecdss could not open %s: %s", path, error)
        raise DssReadError("unreadable_file") from error

    try:
        series = _read_series(dss)
    except DssReadError:
        raise
    except Exception as error:
        # One unreadable record fails the whole read on purpose. Importing a
        # run with silently missing series would be worse than an error.
        log.warning("Reading the catalog of %s failed: %s", path, error)
        raise DssReadError("unreadable_file") from error
    finally:
        # Always release the file. On Windows an open handle would stop the
        # user from moving or deleting the file until the app quits.
        dss.close()

    if not series:
        raise DssReadError("no_time_series")
    return {"dssVersion": dss_version, "series": series}


# =============================================================================
# Helpers
# =============================================================================

def _check_file(path):
    """Make sure `path` is an existing DSS file. Returns the DSS version (6, 7 or None).

    Runs BEFORE hecdss touches the file (it would create or overwrite it).
    Order matches what the user most likely did wrong:
      missing file -> wrong kind of file -> right extension but not DSS inside.
    """
    if not path.is_file():
        raise DssReadError("file_not_found")
    if path.suffix.lower() != ".dss":
        raise DssReadError("not_dss_file")

    try:
        with path.open("rb") as file:
            header = file.read(VERSION_OFFSET + 1)
    except OSError as error:
        # Exists but can't be opened (locked by another program, no permission).
        log.warning("Could not read %s: %s", path, error)
        raise DssReadError("unreadable_file") from error

    # An empty file or a renamed .txt/.xlsx fails here, safely.
    if not header.startswith(DSS_MAGIC):
        raise DssReadError("unreadable_file")

    version_char = header[VERSION_OFFSET:VERSION_OFFSET + 1]
    return {b"6": 6, b"7": 7}.get(version_char)  # None if the header is unusual

def _read_series(dss):
    """Read every time series record and combine date blocks into one entry each."""
    # Keyed by the D-less pathname so that, if a future hecdss stops combining
    # date blocks for us, the blocks still merge into one entry instead of
    # appearing as duplicates. (0.1.33 already combines them: 21 records -> 10.)
    combined = {}

    for item in dss.get_catalog().items:
        record_path = str(item)
        record_type = dss.get_record_type(record_path).name
        if record_type not in TIME_SERIES_TYPES:
            continue

        # get() with the catalog's D range ('01Jan1920-01Jan1950') returns all
        # date blocks of the series in one object.
        record = dss.get(record_path)
        times = list(record.times)
        pathname = f"/{item.A}/{item.B}/{item.C}//{item.E}/{item.F}/"

        entry = combined.get(pathname)
        if entry is None:
            combined[pathname] = {
                "pathname": pathname,
                "partA": item.A,
                "partB": item.B,
                "partC": item.C,
                "partE": item.E,
                "partF": item.F,
                "units": record.units or "",
                "dataType": record.data_type or "",
                "startDate": _to_iso_date(times[0]) if times else None,
                "endDate": _to_iso_date(times[-1]) if times else None,
                # len() of the values array: every time step, missing included.
                "valueCount": len(record.values),
            }
        else:
            # Another block of a series we've already seen: widen the date
            # range and add up the counts. ISO dates compare correctly as text.
            if times:
                start, end = _to_iso_date(times[0]), _to_iso_date(times[-1])
                entry["startDate"] = min(filter(None, [entry["startDate"], start]))
                entry["endDate"] = max(filter(None, [entry["endDate"], end]))
            entry["valueCount"] += len(record.values)

    return [combined[key] for key in sorted(combined)]


def _to_iso_date(moment):
    """Turn a hecdss timestamp into the ISO calendar date DSS means by it.

    DSS writes the end of a day as 24:00 (e.g. '31OCT1921 24:00' = end of
    October). Python's datetime has no 24:00, so hecdss gives the next
    midnight instead: 1921-11-01 00:00. Any timestamp exactly at midnight is
    therefore really "24:00 of the previous day", so we step back one day:

        1921-11-01 00:00  ->  1921-10-31   (October's monthly value)
        1921-10-02 00:00  ->  1921-10-01   (1 Oct's daily value)
        1921-12-20 08:00  ->  1921-12-20   (not midnight: unchanged)

    This is the same date HEC-DSSVue shows, and the month (first 7 chars)
    matches what the JS reader reports, e.g. '1921-10'.
    """
    if (moment.hour, moment.minute, moment.second, moment.microsecond) == (0, 0, 0, 0):
        moment = moment - timedelta(days=1)
    return moment.date().isoformat()
