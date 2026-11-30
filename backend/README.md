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
| `dss_reader.py` | Reads HEC-DSS files. The **only** file that imports `hecdss` |
| `database.py` | Opens `calsim.db`, runs `db/schema.sql`, database queries (`list_runs`, `list_variables`, `read_variable_values`) |
| `requirements.txt` | Python packages (`hecdss`, `numpy`) |
| `tests/` | `unittest` tests (standard library only) |

## Setup (Windows)

Needs Python 3.10 or newer. From the **repo root**:

```
py -3 -m pip install -r backend/requirements.txt
```

The database service and its commands use only Python's standard library and run on Windows, Mac and Linux without pip packages. The requirements above are for future DSS processing; `hecdss` has no Mac build. Electron starts `py -3` on Windows or `python3` elsewhere; `CALSIM_PYTHON` can override the executable.

## Running the tests

From the **repo root**:

```
py -3 -m unittest discover backend/tests -v
```

(`python` or `python3` instead of `py -3` on other systems.) The tests create temporary folders
and delete them afterwards; they never touch your real `.calsim-data.local/`. One test starts
`service.py` as a real child process, the same way Electron does.
The DSS reader tests need `hecdss`; without it (e.g. on a Mac) they are skipped, not failed.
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
| `read_variable_values` | `{ "variableId": 1 }` | `{ variableId, units, points: [{ date, value }] }` for one ready series, oldest first; missing values are `null` |
| `list_runs` | none | Array of runs, newest first, same camelCase shape as `createRun()` in `frontend/src/data/runModel.js`, plus `errorMessage` and `dssVersion`. `catalogSummary` is `{ seriesCount, variableCount, startDate, endDate }` for `ready` runs, `null` otherwise |

| `read_catalog` | `{ "path": "C:\\...\\run.dss" }` | `{ dssVersion, series: [...] }`, the time series catalog of a DSS file on disk. Reads only, saves nothing. See below |

### Variable Search catalog (SCRUM-212)

`list_variables` takes no arguments and returns `{ runs, variables, waterYearTypes: {} }`.
Only `ready` runs are included. Variables carry the numeric series `id`, string `runId`,
`runName`, `identifier` (B part), `description`, `units`, `location` (B suffix after `_`),
`componentType` (C part), `nodeCategory` (B prefix classification), `interval` (E part),
`startMonth`, `endMonth`, and `source: "database"`. Unknown metadata stays empty; no sample
records or time-series values are generated. Water-year classifications are unavailable in
this catalog and the control is disabled. Search, filters, sorting and paging operate on
this returned snapshot. An existing database is upgraded with an empty `series.description`
column without replacing its data.

### Reading a DSS catalog (SCRUM-220)

`read_catalog` returns `{ dssVersion, series }`. `dssVersion` is `7`, `6` or `null`. Each
series has `pathname`, `partA`, `partB`, `partC`, `partE`, `partF`, `units`, `dataType`,
`startDate`, `endDate` and `valueCount`: the same fields as the `series` table.

- Regular and irregular time series only; paired data, text and grids are skipped.
- `pathname` has an empty D part (`/CALSIM/S_SHSTA/STORAGE//1Month/L2020A/`): one entry
  stands for all of a series' date blocks.
- `startDate` / `endDate` are ISO `YYYY-MM-DD` **period-end** dates. hecdss reports DSS's
  "31OCT1921 24:00" as `1921-11-01 00:00`; we convert it back to `1921-10-31`, so the month
  is the one the value belongs to (October), matching HEC-DSSVue and the JS reader.
- `valueCount` counts time steps, including missing values.
- The interval (E part) is spelled the way hecdss returns it: `1Month`, `1Day`, `IR-Year`
  (not `1MON`).

Errors (codes are stable, messages are shown to users):

| Code | When |
|---|---|
| `invalid_args` | No `path`, or it isn't a non-empty string |
| `file_not_found` | Nothing at that path (or it's a folder) |
| `not_dss_file` | Extension isn't `.dss` (any case) |
| `unreadable_file` | Not a DSS file inside, damaged, DSS 6, or locked by another program |
| `no_time_series` | A valid DSS file with no time series |
| `dss_library_unavailable` | `hecdss` isn't installed (e.g. on a Mac) |

**Why the file is checked before hecdss opens it:** hecdss opens files read-write. Given a
path that doesn't exist it creates a new DSS file there, and it overwrites an empty file.
`dss_reader.py` checks that the file exists and starts with `ZDSS` first. Reading a valid
file does not change it (a test checks the file's hash).

At startup the service logs `DSS reader ready` or `DSS reader unavailable: ...` to
`desktop.log`. A missing `hecdss` is not fatal; every other command keeps working.


Electron permits only allow-listed commands from its own main frame. Requests have a
30-second timeout; a stopped/stalled service is restarted on retry. Quitting closes stdin.

## Calling the backend from React (SCRUM-222)

Pages and hooks use `frontend/src/services/backend.js`, never `window.calsim` directly:

```js
import { callBackend, BackendError, getFilePath, isBackendAvailable } from '../services/backend.js';

const runs = await callBackend('list_runs');                         // the reply's result
const catalog = await callBackend('read_catalog', { path: getFilePath(file) });
```

- `callBackend(command, args)` returns `result`, or throws `BackendError` with `.code` and a
  user-safe `.message` (the same codes as the tables above).
- `isBackendAvailable()` is `false` in the browser (`npm run dev`) and in tests. Then
  `callBackend` throws `backend_unavailable`; pages should fall back instead of failing.
- `getFilePath(file)` returns the real disk path of a picked or dropped `File`, or `null` in
  the browser. Electron 32+ removed `File.path`, so this is the only way to get it.

The preload (`frontend/electron/preload.cjs`) exposes only `window.calsim.call` and
`window.calsim.getPathForFile`. Never expose `ipcRenderer`.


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
