# CalSim 3 Copilot

**A desktop app for exploring and comparing CalSim 3 simulation results.**

CSC 190/191 Senior Project at Sacramento State · Team NULL

| | |
|---|---|
| **Client** | MBK Engineers |
| **Product Owner** | Shankar Parvathinathan |
| **Instructor & Lab Advisor** | Prof. Kenneth Elliott |
| **Course** | CSC 190 Senior Project, Fall 2026 · CSC 191, Spring 2027 |

![CalSim 3 Copilot Dashboard](docs/images/dashboard.png)

## Contents

- [Synopsis](#synopsis)
- [Features](#features)
- [Screenshots](#screenshots)
- [Architecture](#architecture)
- [Database (ERD)](#database-erd)
- [Built with](#built-with)
- [Developer instructions](#developer-instructions)
- [Testing](#testing)
- [Deployment](#deployment)
- [Timeline](#timeline)
- [Team](#team)
- [Acknowledgments](#acknowledgments)
- [License](#license)

## Synopsis

CalSim 3 is a water resources planning model jointly developed by the California Department of Water Resources and the U.S. Bureau of Reclamation to simulate operations of the State Water Project and the Central Valley Project. Our client, MBK Engineers, is a consulting engineering firm in Sacramento that has served water resources clients for over 50 years.

CalSim 3 simulations produce many time series for reservoirs, rivers, diversions, and deliveries, stored in HEC-DSS files. Engineers currently need specialized tools and manual work to find the right variables, make plots, compare scenarios, and investigate unusual results.

CalSim 3 Copilot is a Windows desktop app that puts this work in one place. Engineers import completed runs from HEC-DSS files, then search variables, chart results, and compare two runs. Files are read on the engineer's own computer, so nothing is uploaded.

## Features

| Page | What it does |
|---|---|
| **Dashboard** | Overview of imported runs, time series, and variables, with quick actions. |
| **Import Data** | Drag and drop an HEC-DSS file and name the run. Each run stays linked to its source file. Imported runs are kept for the current session. |
| **Simulation Runs** | Search, filter by status, and sort saved runs. |
| **Variable and Location Search** | Find saved variables by identifier, description, or location, filter the results, and graph the selected variable. |
| **Data Explorer** | Pick a run, variable, and date range and see the variable name and units. *Chart in progress.* |
| **Compare Runs** | Chart a baseline run and an alternative run together and see the average and maximum difference. |
| **Anomaly Detection** | Machine-learning-assisted workflow that flags unusual monthly values for engineer review. *Prototype; detection engine in progress.* |

## Screenshots

**Import Data:** add a completed CalSim 3 run from an HEC-DSS file.

![Import Data page](docs/images/import-data.png)

**Variable and Location Search:** find saved variables and filter the results.

![Variable and Location Search page](docs/images/variable-search.png)

## Architecture

CalSim 3 Copilot runs entirely on the engineer's computer. There is no web server. The React pages talk to a Python data service through Electron, one JSON message per line.

```mermaid
flowchart LR
    UI["React + Vite pages"] --> Bridge["window.calsim<br/>(preload script)"]
    Bridge --> Main["Electron main process"]
    Main -- "JSON request (stdin)" --> Py["Python data service<br/>backend/service.py"]
    Py -- "JSON reply (stdout)" --> Main
    Py --> DB[("SQLite<br/>calsim.db")]
    Py --> DSS["pydsstools<br/>reads HEC-DSS files"]
```

| Folder | What it holds |
|---|---|
| `frontend/src/pages/` | One file per page (`DataExplorer.jsx`, `VariableSearch.jsx`, ...) with its CSS file next to it |
| `frontend/src/components/` | Shared UI pieces (`PageHeader.jsx`, `ActiveRunContext.js`) |
| `frontend/src/features/<feature>/` | Logic and sub-components for one feature (`variableSearch`, `comparison`, `importData`, `anomalyDetection`) |
| `frontend/src/data/` | Data models (`runModel.js`) |
| `frontend/electron/` | Electron main process and preload |
| `backend/` | Python data service ([backend/README.md](backend/README.md)) |
| `db/` | SQLite schema and its tests ([db/README.md](db/README.md)) |

## Database (ERD)

The SQLite database is defined in [`db/schema.sql`](db/schema.sql). A **run** is one imported CalSim 3 simulation. A **series** is one DSS record in that run. **series_values** holds the saved monthly values for a series. Deleting a run deletes its series and values.

```mermaid
erDiagram
    direction LR
    runs ||--o{ series : "has"
    series ||--o{ series_values : "has"
    runs {
        TEXT id PK "e.g. run-1794297600000"
        TEXT name "unique, not case-sensitive"
        TEXT description
        TEXT source_file_name
        TEXT file_path
        TEXT imported_at
        TEXT status "processing, ready, or failed"
        TEXT error_message
        INTEGER dss_version "6 or 7"
    }
    series {
        INTEGER id PK
        TEXT run_id FK
        TEXT pathname "/A/B/C//E/F/"
        TEXT part_a
        TEXT part_b "variable or location"
        TEXT part_c "category"
        TEXT part_e "interval"
        TEXT part_f
        TEXT units
        TEXT data_type
        TEXT description
        TEXT start_date
        TEXT end_date
        INTEGER value_count
    }
    series_values {
        INTEGER series_id PK, FK
        TEXT date PK
        REAL value
    }
```

The `run_summary` view adds up each run's series count, variable count, and date range from `series`.

## Built with

React 19 · Vite · JavaScript · Electron · Python · SQLite · pydsstools · Vitest · React Testing Library · Python unittest · GitHub · Jira · Figma

## Developer instructions

### Desktop development on Windows

Install Node.js 22.12 or newer with npm and Python 3.10 or newer (`py -3` on Windows, `python3` on Mac/Linux). From `frontend`, install the locked dependencies and start Electron:

```powershell
npm ci
npm run desktop:dev
```

`npm run dev` is also available for browser-based UI development.
`npm run desktop:dev` refreshes the window as you edit and stops its development server when you close it.
Use `npm run desktop:start` to build and open the production UI locally. If the build fails, the command reports the error and exits.
Development launches store their local data in `.calsim-data.local/` at the repository root.
Variable Search and its charts read ready-run catalogs and saved observations from `calsim.db` through the Python service; they do not
use the session-only Import Data file or sample variables. An empty database shows an empty state.
The saved-run import pipeline must populate `runs`, `series`, and `series_values`; this query feature does not
persist session imports. Browser-only development shows a desktop-access message on this page.
For isolated desktop QA, set `CALSIM_DATA_DIR` to a separate data folder before launching.
Set `CALSIM_PYTHON` to an interpreter executable if Python is not on PATH.

To read real DSS files on Windows, set up the Python reader first. The steps are in [backend/README.md](backend/README.md#setup-windows).

### Git and Jira workflow

- Never commit directly to `main`. All work goes through a pull request.
- Use one branch per Jira story, named `feature/scrum-<number>-<short-name>`.
- Start every commit message with the Jira key: `SCRUM-205 Show applied variable name above the chart`.
- A teammate who did not write the code reviews the pull request before it is merged.
- Run the tests in [Testing](#testing) before you push.

### AI coding rules (Cline)

The team uses the Cline extension for VS Code. Shared rules live in the repo so every AI agent follows the same conventions:

- `.clinerules/`: always-on rules (project context, React style, unit tests, README updates, Git and Jira workflow, Python backend).
- `.cline/skills/`: step-by-step skills Cline uses for specific jobs (`add-backend-command`, `connect-page-to-real-data`).

Install Cline from the VS Code Extensions view and add your own API key in its settings. Keep **Execute commands** unchecked so Cline asks before running terminal commands. Never commit API keys.

## Testing

| Part | Tools | Command |
|---|---|---|
| Frontend | Vitest + React Testing Library | `npm test` and `npm run lint` from `frontend/` |
| Backend | Python `unittest` | `py -3 -m unittest discover backend/tests -v` from the repo root |
| Database schema | Python `unittest` | `py -3 -m unittest db/test_schema.py -v` from the repo root |

Use `python3` instead of `py -3` on Mac and Linux. The backend and schema tests use temporary folders, so they never touch your real `.calsim-data.local/`.

> **CSC 191:** This section is a placeholder. The full test plan will be added in CSC 191.

## Deployment

### Build the portable Windows app

Run these commands from `frontend` after `npm ci`:

```powershell
npm run lint
npm run desktop:pack
```

The no-install Windows x64 executable is created at
`frontend/release/CalSim3-Copilot-0.1.0-portable.exe`.
Copy the executable to a writable folder and double-click it to open the Dashboard.
It includes the desktop runtime, built interface, Python service source and SQLite schema. It runs without a separate Node.js installation or development server. Database features require Python 3.10+ installed on the machine; the interpreter is not bundled.

The first launch creates `CalSim3Data/` beside the executable. `settings/` holds the saved window size and maximized state, `session/` holds browser session data and cache, and `logs/` holds desktop startup logs. Keep that folder beside the executable when moving the app if you want to retain its settings.

This development build is unsigned. Windows may show an unknown-publisher warning.

> **CSC 191:** This section is a placeholder. Release and delivery steps for the client will be added in CSC 191.

## Timeline

We work in two-week Scrum sprints tracked in Jira (project `SCRUM`).

### CSC 190 (Fall 2026): done

| Sprint | Dates | Stories done | Story points |
|---|---|---|---|
| Sprint 1 | Oct 11 – Oct 18, 2026 | 14 | 24 |
| Sprint 2 | Oct 20 – Nov 1, 2026 | 10 | 24 |
| Sprint 3 | Nov 2 – Nov 15, 2026 | 14 | 20 |
| Sprint 4 | Nov 17 – Nov 29, 2026 | 13 | 25 |

### CSC 191 (Spring 2027): planned

Sprint dates, stories, owners, and story points come from our Jira board. Open a sprint below to see its stories.

| Sprint | Dates | Milestones | Points |
|---|---|---|---|
| Sprint 5 | Jan 25 – Feb 7, 2027 | Imported runs saved to the database · Data Explorer time-series chart · Dashboard, Simulation Runs, and Variable Search refresh after imports · Anomaly analysis set up from an imported file | 19 |
| Sprint 6 | Feb 7 – Feb 20, 2027 | Chart tools (inspect, zoom, reset) · Import results and failure details · Dashboard restores the saved workspace · Variable Search month-range filter | 14 (+1 story not pointed yet) |
| Sprint 7 | Feb 21 – Mar 6, 2027 | Time-series details panel · Anomaly detection engine in the Python service · Edit saved run details · Import progress | 16 (+1 story not pointed yet) |
| Sprint 8 | Mar 7 – Mar 21, 2027 | Loading progress and cancel · Delete a saved run · Saved anomaly results and review decisions · Python backend packaged with the app | 16 (+1 story not pointed yet) |
| Sprint 9 | Mar 22 – Apr 4, 2027 | Testing with real CalSim files · Explain and filter anomaly findings · WRESL source preview · No-data help in Data Explorer | 18 (+1 story not pointed yet) |
| | **May 14, 2027** | **Main features complete** (last day of instruction) | |

<details>
<summary><b>Sprint 5</b> (Jan 25 – Feb 7, 2027) · 9 stories · 19 points</summary>

| Story | Owner | Points |
|---|---|---|
| SCRUM-19 Data Explorer - View time-series chart | Ezequiel Magallanes | 2 |
| SCRUM-34 Data Explorer - View loading message | Ezequiel Magallanes | 1 |
| SCRUM-38 Data Explorer - View no-data message | Ezequiel Magallanes | 1 |
| SCRUM-260 Dashboard — Reflect runs imported during the current session | Wenhui Huang | 1.25 |
| SCRUM-264 Anomaly Detection — Configure an analysis using an imported DSS file | Wenhui Huang | 1.5 |
| SCRUM-268 Dashboard and Anomaly Detection — Carry the active run into analysis setup | Wenhui Huang | 1.25 |
| SCRUM-319 Import - Save imported runs to database | Austin Carrizosa | 4 |
| SCRUM-333 Simulation Runs: Refresh Saved Runs | Pradyun Viswanathan | 4 |
| SCRUM-348 Variable Search - Refresh after a saved DSS import | Skyler Kendrick | 3 |

</details>

<details>
<summary><b>Sprint 6</b> (Feb 7 – Feb 20, 2027) · 10 stories · 14 points (+1 story not pointed yet)</summary>

| Story | Owner | Points |
|---|---|---|
| SCRUM-20 Data Explorer - Inspect chart data point | Ezequiel Magallanes | 1 |
| SCRUM-21 Data Explorer - Zoom in on chart | Ezequiel Magallanes | 1 |
| SCRUM-22 Data Explorer - Zoom out on chart | Ezequiel Magallanes | 1 |
| SCRUM-23 Data Explorer - Reset chart view | Ezequiel Magallanes | 1 |
| SCRUM-133 Import - Show import result (success or failure) | Austin Carrizosa | — |
| SCRUM-272 Dashboard — Restore the saved workspace on startup | Wenhui Huang | 1.25 |
| SCRUM-276 Anomaly Detection — Configure an analysis from saved runs | Wenhui Huang | 1 |
| SCRUM-280 Anomaly Detection — Prepare saved observations for the detector | Wenhui Huang | 1.75 |
| SCRUM-336 Simulation Runs: Display Import Status and Failure Details | Pradyun Viswanathan | 4 |
| SCRUM-349 Variable Search - Filter the chart by month range | Skyler Kendrick | 2 |

</details>

<details>
<summary><b>Sprint 7</b> (Feb 21 – Mar 6, 2027) · 14 stories · 16 points (+1 story not pointed yet)</summary>

| Story | Owner | Points |
|---|---|---|
| SCRUM-26 Data Explorer - View time-series metadata | Ezequiel Magallanes | 0.5 |
| SCRUM-27 Data Explorer - View time-series identifier | Ezequiel Magallanes | 0.5 |
| SCRUM-28 Data Explorer - View time-series location | Ezequiel Magallanes | 0.5 |
| SCRUM-29 Data Explorer - View time-series category | Ezequiel Magallanes | 0.5 |
| SCRUM-30 Data Explorer - View metadata units | Ezequiel Magallanes | 0.5 |
| SCRUM-31 Data Explorer - View time-series interval | Ezequiel Magallanes | 0.5 |
| SCRUM-32 Data Explorer - View source simulation run | Ezequiel Magallanes | 0.5 |
| SCRUM-33 Data Explorer - View source HEC-DSS file | Ezequiel Magallanes | 0.5 |
| SCRUM-113 Anomaly Detection — Calculate findings in the Python service | Wenhui Huang | 2 |
| SCRUM-128 Import - Show Import Progress | Austin Carrizosa | — |
| SCRUM-284 Anomaly Detection — Connect Analyze and Cancel to the running job | Wenhui Huang | 1.25 |
| SCRUM-291 Dashboard — Show recent analysis activity | Wenhui Huang | 0.75 |
| SCRUM-339 Simulation Runs: Edit Saved Run Metadata | Pradyun Viswanathan | 5 |
| SCRUM-350 Variable Search - Carry the exact saved series into analysis | Skyler Kendrick | 3 |

</details>

<details>
<summary><b>Sprint 8</b> (Mar 7 – Mar 21, 2027) · 9 stories · 16 points (+1 story not pointed yet)</summary>

| Story | Owner | Points |
|---|---|---|
| SCRUM-35 Data Explorer - View loading progress | Ezequiel Magallanes | 2 |
| SCRUM-36 Data Explorer - View retrieval details | Ezequiel Magallanes | 1 |
| SCRUM-37 Data Explorer - Cancel data loading | Ezequiel Magallanes | 1 |
| SCRUM-295 Anomaly Detection — Save and reopen completed results | Wenhui Huang | 1.75 |
| SCRUM-299 Anomaly Detection — Persist individual and bulk review decisions | Wenhui Huang | 1.25 |
| SCRUM-303 Dashboard — Resume reviews from recent activity | Wenhui Huang | 1 |
| SCRUM-324 Import – Package the Python backend with the desktop app | Austin Carrizosa | — |
| SCRUM-342 Simulation Runs: Delete a Saved Run | Pradyun Viswanathan | 5 |
| SCRUM-351 Variable Search - Reconcile search state after a saved run changes | Skyler Kendrick | 3 |

</details>

<details>
<summary><b>Sprint 9</b> (Mar 22 – Apr 4, 2027) · 13 stories · 18 points (+1 story not pointed yet)</summary>

| Story | Owner | Points |
|---|---|---|
| SCRUM-24 Data Explorer - Open run comparison | Ezequiel Magallanes | 0.5 |
| SCRUM-25 Data Explorer - Open anomaly detection | Ezequiel Magallanes | 0.5 |
| SCRUM-39 Data Explorer - View no-data guidance | Ezequiel Magallanes | 1 |
| SCRUM-40 Data Explorer - Change unavailable date range | Ezequiel Magallanes | 1 |
| SCRUM-41 Data Explorer - Choose another variable | Ezequiel Magallanes | 0.5 |
| SCRUM-42 Data Explorer - Return to variable search | Ezequiel Magallanes | 0.5 |
| SCRUM-307 Anomaly Detection — Explain a finding using its recorded evidence | Wenhui Huang | 1.25 |
| SCRUM-311 Anomaly Detection — Filter findings by review status | Wenhui Huang | 1.25 |
| SCRUM-315 Dashboard — Find previous analyses by run | Wenhui Huang | 1.5 |
| SCRUM-328 Import – Hardening with real CalSim files | Austin Carrizosa | — |
| SCRUM-345 Simulation Runs: Verify the Saved-Run Workflow | Pradyun Viswanathan | 4 |
| SCRUM-352 Variable Search - Verify the workflow with representative CalSim runs | Skyler Kendrick | 3 |
| SCRUM-353 Variable Search - Preview WRESL source for a matched variable | Skyler Kendrick | 3 |

</details>

#### Variable and Location Search (Skyler Kendrick)

| Sprint | Milestone | Jira story | Estimated points |
|---|---|---|---:|
| Sprint 5 | Find and chart variables immediately after a saved HEC-DSS import. | [SCRUM-348](https://teamnullcsus.atlassian.net/browse/SCRUM-348) | 3 |
| Sprint 6 | Inspect a selected month range in a saved variable's chart. | [SCRUM-349](https://teamnullcsus.atlassian.net/browse/SCRUM-349) | 2 |
| Sprint 7 | Open Compare Runs or Anomaly Detection with the exact saved run and series selected in search. | [SCRUM-350](https://teamnullcsus.atlassian.net/browse/SCRUM-350) | 3 |
| Sprint 8 | Keep search results and selections consistent when saved runs are renamed or deleted. | [SCRUM-351](https://teamnullcsus.atlassian.net/browse/SCRUM-351) | 3 |
| Sprint 9 | Verify search, charting, and analysis handoff with representative CalSim runs on the portable Windows app. | [SCRUM-352](https://teamnullcsus.atlassian.net/browse/SCRUM-352) | 3 |
| Sprint 9 (stretch) | Preview the WRESL source for one variable mapping agreed with the product owner. | [SCRUM-353](https://teamnullcsus.atlassian.net/browse/SCRUM-353) | 3 |

## Team

| Name | Main areas |
|---|---|
| Santiago Alvarado | Compare Runs |
| Austin Carrizosa | Import Data, database schema, Python backend |
| Wenhui Huang | Dashboard, Anomaly Detection, Windows packaging |
| Skyler Kendrick | Variable and Location Search |
| Ezequiel Magallanes | Data Explorer, team Cline rules |
| Pradyun Viswanathan | Simulation Runs |

## Acknowledgments

Thank you to Shankar Parvathinathan and MBK Engineers for sponsoring our project, and to Professor Kenneth Elliott for his guidance.

## License

This project is licensed under the [MIT License](LICENSE).
