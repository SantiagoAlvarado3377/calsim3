# `backend/`: Python data service (SCRUM-218)

A small Python program the desktop app starts in the background. It reads HEC-DSS files and
owns the SQLite database (`calsim.db`, built from `db/schema.sql`). React never talks to it
directly:

```
React page → callDatabase() → window.calsim (preload) → Electron main → Python stdin
                                                                       ← Python stdout
```

There is **no local web server**. Electron's security setup blocks http/ws requests, so the
two processes talk over the child process's stdin/stdout pipes, one JSON message per line.

| File | What it is |
|---|---|
| `service.py` | Entry point: reads requests from stdin, runs the command, writes the reply to stdout |
| `database.py` | Opens `calsim.db`, runs `db/schema.sql`, database queries (`list_runs`, `list_variables`, `read_variable_values`) |
| `dss_reader.py` | Read-only DSS 6/7 reader on pydsstools for Compare Runs session files (`dss_catalog`, `dss_read_series`) |
| `requirements.txt` | Python packages (`hecdss`, `numpy`, `pydsstools`) |
| `tests/` | `unittest` tests (standard library only) |

## Setup (Windows)

Use **64-bit Python 3.12** for desktop DSS reads. The pinned `pydsstools` release
does not provide a Windows wheel for Python 3.14. From the **repo root** in PowerShell:

```powershell
py -3.12 -m venv .test-data.local/dss-venv
$env:CALSIM_PYTHON = (Resolve-Path '.test-data.local/dss-venv/Scripts/python.exe').Path
& $env:CALSIM_PYTHON -m pip install -r backend/requirements.txt
Set-Location frontend
npm run desktop:start
```

Run the desktop launch command in the same PowerShell session, or set `CALSIM_PYTHON`
again in a new one. Close any running desktop instance before relaunching.

The database commands use Python's standard library. The desktop DSS reader
uses `pydsstools` for DSS 7 on Windows x64 and Linux x86_64, and for DSS 6 on
Windows x64. The reader reports skipped unreadable records and keeps readable
monthly series available. Electron defaults to `py -3` on Windows and
`python3` elsewhere when `CALSIM_PYTHON` is unset and no Mac reader is configured.

## Setup (Apple Silicon macOS)

Install Apple Silicon Python 3.10+ on macOS 14 or newer. DSS 6 migration uses
an Intel JDK 17 and Rosetta. Download and mount the official
[Vortex 1.0.0 Mac disk image](https://github.com/HydrologicEngineeringCenter/Vortex/releases/tag/v1.0.0)
to access its HEC DSS migrator. You can use the app directly from the mounted image for setup.

From the repo root, run setup with the mounted `vortex-ui.app` path:

```sh
bash tools/dss-validation/setup-macos-dss.sh /path/to/vortex-ui.app
cd frontend
npm run desktop:dev
```

Setup verifies the migrator JAR and installs the Mac reader in the workspace's
`dss-runtime` folder. Electron uses that Python environment on the next launch.
The service migrates DSS 6 files in a temporary copy, reads regular time series
using `pyheclib`, and records the source as DSS 6. DSS 7 files skip migration.
For a separate data directory, use the same `CALSIM_DATA_DIR` for setup and launch.

## Running the tests

From the **repo root**:

```
py -3 -m unittest discover backend/tests -v
```

(`python` or `python3` instead of `py -3` on other systems.) The tests create temporary folders
and delete them afterwards; they never touch your real `.calsim-data.local/`. One test starts
`service.py` as a real child process, the same way Electron does.

Use `& $env:CALSIM_PYTHON -m unittest discover backend/tests -v` from the repo
root to exercise the real DSS fixture with the configured reader.

The schema has its own tests: `py -3 -m unittest db/test_schema.py -v`.

## Running the service by hand

Useful for debugging without Electron:

```
py -3 backend/service.py --data-dir .calsim-data.local
```

Then type a request and press Enter:

```
{"id": 1, "command": "ping"}
```

Close it with Ctrl+Z then Enter (Windows) or Ctrl+D (Mac/Linux). Closing stdin is also how
Electron stops it when the app quits.

## Message format

One JSON object per line, in both directions.

```
request   {"id": 1, "command": "ping", "args": {}}
success   {"id": 1, "ok": true,  "result": {...}}
error     {"id": 1, "ok": false, "error": {"code": "unknown_command", "message": "..."}}
```

- `id` is chosen by the caller and echoed back, so replies can be matched to requests.
- `args` is optional (missing or `null` = `{}`).
- `message` is safe to show a user. Technical details (tracebacks) go to stderr, which Electron
  copies into `desktop.log` with a `[backend]` prefix.

Error codes every command can return:

| Code | Meaning |
|---|---|
| `invalid_request` | Not valid JSON, not an object, no `command`, or `args` isn't an object |
| `unknown_command` | No command with that name |
| `database_unavailable` | SQLite query failed; retry after checking the local database |
| `backend_unavailable` | Desktop could not start/reach the service, or a request timed out |
| `internal_error` | A bug in a command; see `desktop.log` |

**stdout is reserved for replies.** Never `print()` in this folder; use
`logging.getLogger(__name__)`. (The service redirects stray output to stderr as a safety net,
but don't rely on it.)

## Commands

| Command | Args | Result |
|---|---|---|
| `ping` | none | `{ version, dbPath }` |
| `list_variables` | none | Ready-run catalog snapshot described below |
| `dss_import_run` | `{ path, name, description? }` | Saved ready run in the same shape as `list_runs`, with `skippedBlocks` if any records were unreadable |
| `read_variable_values` | `{ "variableId": 1 }` | `{ variableId, units, points: [{ date, value }] }` for one ready series, oldest first; missing values are `null` |
| `list_runs` | none | Array of runs, newest first, same camelCase shape as `createRun()` in `frontend/src/data/runModel.js`, plus `errorMessage` and `dssVersion`. `catalogSummary` is `{ seriesCount, variableCount, startDate, endDate }` for `ready` runs, `null` otherwise |

### Variable Search catalog (SCRUM-212)

`list_variables` takes no arguments and returns `{ runs, variables, waterYearTypes: {} }`.
Only `ready` runs are included. Variables carry the numeric series `id`, string `runId`,
`runName`, `pathname` (the canonical DSS pathname without the D-part), `identifier` (B part),
`description`, `units`, `location` (B suffix after `_`),
`componentType` (C part), `nodeCategory` (B prefix classification), `interval` (E part),
`startMonth`, `endMonth`, and `source: "database"`. The pathname retains the A, B, C, E and F
parts needed to identify the same series across runs. Unknown metadata stays empty; no sample
records or time-series values are generated. Water-year classifications are unavailable in
this catalog and the control is disabled. Search, filters, sorting and paging operate on
this returned snapshot. An existing database is upgraded with an empty `series.description`
column without replacing its data.

`dss_import_run` opens the selected file read-only. It saves regular time series
with daily or longer intervals and at least one observation. The run, catalog,
and observations are committed together. Readable records are saved even if some
records are unreadable. Duplicate names and files without importable series return
an error, and a failed import leaves no saved run.

Electron permits only allow-listed commands from its own main frame. Database
queries have a 30-second timeout. A run import can take up to 10 minutes.
A stopped or stalled service is restarted on retry. Quitting closes stdin.

## Adding a command

1. In `service.py`, write a function and register it with one line:

   ```python
   @command("get_run")
   def get_run(args, ctx):
       run_id = args.get("runId")
       ...                          # use ctx.connection for the database
       return {...}                 # anything JSON can represent
   ```

   For an error the user should see, `raise CommandError("run_not_found", "That run no longer exists.")`.
   Put SQL in `database.py`, not in the handler.
2. Add the command name to the allow-list in `frontend/electron/backend.cjs`, or Electron will
   refuse to forward it.
3. Add a test in `backend/tests/` and a row to the table above.
### Variable values (SCRUM-215)

`read_variable_values` accepts a positive SQLite series id (not its name). The query
is limited to that series in a ready run, keeping identical identifiers in different
runs separate. Missing/deleted/unready series return `variable_not_found`; invalid
ids return `invalid_args`. Dates are ISO `YYYY-MM-DD`; invalid calendar dates are
skipped and missing/non-finite observations become `null` to break chart lines.
Catalog-only series return an empty points array. No DSS reads or sample values
are used by this command. See `db/README.md` for the import contract.
