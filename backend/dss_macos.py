"""macOS DSS reader backed by pyheclib and HEC's DSS 7 migrator."""

import logging
import os
import shutil
import subprocess
import tempfile
from contextlib import ExitStack
from itertools import repeat
from pathlib import Path
from types import SimpleNamespace

from dss_reader import DssReadError, header_version

log = logging.getLogger(__name__)
SETUP_HINT = "From the repo root, run bash tools/dss-validation/setup-macos-dss.sh with the HEC migrator JAR."
JAVA_SOURCE = Path(__file__).with_name("MigrateDss.java")
REGULAR_TS_TYPES = (100, 105)  # HEC regular time series, single and double precision


def _migration_jar():
    jar = Path(os.environ.get("CALSIM_DSS_MIGRATOR_JAR", ""))
    if not jar.is_file():
        raise DssReadError("dss_migration_unavailable", f"The HEC DSS 6 migrator is missing. {SETUP_HINT}")
    return jar.resolve()


def _migrate(path, jar, scratch):
    try:
        java_home = subprocess.run(
            ["/usr/libexec/java_home", "-F", "-a", "x86_64", "-v", "17"],
            check=True, capture_output=True, text=True, timeout=15,
        ).stdout.strip()
    except (OSError, subprocess.SubprocessError) as error:
        raise DssReadError("dss_migration_unavailable", "DSS 6 import requires an Intel JDK 17 on this Mac.") from error

    try:
        subprocess.run(
            ["/usr/bin/arch", "-x86_64", str(Path(java_home) / "bin" / "java"),
             f"-Djava.io.tmpdir={scratch}", "-cp", str(jar), str(JAVA_SOURCE), str(path), str(scratch / "native")],
            check=True, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace", timeout=150,
        )
    except subprocess.TimeoutExpired as error:
        raise DssReadError("dss_migration_failed", "Converting the DSS 6 file timed out. Please try again.") from error
    except subprocess.CalledProcessError as error:
        log.warning("HEC DSS migration failed: %s", error.stdout[-1500:])
        raise DssReadError("dss_migration_failed", "HEC could not convert this DSS 6 file. See desktop.log for details.") from error
    except OSError as error:
        raise DssReadError("dss_migration_unavailable", "Could not start the Intel Java runtime for DSS 6 migration.") from error
    if header_version(path) != 7:
        raise DssReadError("dss_migration_failed", "The converted file is not a DSS 7 file.")


class _Stamp:
    def __init__(self, moment):
        self.moment = moment

    def datetime(self):
        return self.moment

    def is_undefined(self):
        return False


class MacDss:
    def __init__(self, path, version):
        jar = _migration_jar() if version == 6 else None
        try:
            import pyheclib
        except (ImportError, OSError) as error:
            raise DssReadError("dss_library_unavailable", f"The Mac DSS reader is unavailable. {SETUP_HINT}") from error

        with ExitStack() as cleanup:
            scratch = Path(cleanup.enter_context(tempfile.TemporaryDirectory(prefix="calsim-dss-")))
            copy = scratch / "input.dss"
            try:
                # pyheclib uses read/write mode, so only give it a copy.
                shutil.copyfile(path, copy)
                if jar:
                    _migrate(copy, jar, scratch)
                self._file = pyheclib.open(str(copy))
            except DssReadError:
                raise
            except Exception as error:
                log.warning("Could not prepare DSS file for the Mac reader: %s", error)
                raise DssReadError("corrupt", "The Mac DSS reader could not open this file. See desktop.log for details.") from error
            cleanup.callback(self._file.close)
            self._cleanup = cleanup.pop_all()

    def search_path(self):
        # pyheclib reads an entire series across all of its dated blocks.
        return list(dict.fromkeys(str(path.without_date()) for path, code in self._file.catalog(with_types=True)
                                  if code in REGULAR_TS_TYPES))

    def read_ts(self, pathname, value_precision):
        record = self._file.read(pathname)
        return SimpleNamespace(data_units=record.unit, data_type=record.type,
                               times=map(_Stamp, record.times), values=record.values, nodata=repeat(False))

    def close(self):
        self._cleanup.close()
