# calsim3
CSC 190/191 Senior Project – CalSim 3 data analysis and visualization application

## Desktop development on Windows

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

## Build the portable Windows app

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

## AI coding rules (Cline)

The team uses the Cline extension for VS Code. Shared rules live in the repo so every AI agent follows the same conventions:

- `.clinerules/`: always-on rules (project context, React style, unit tests, README updates, Git and Jira workflow, Python backend).
- `.cline/skills/`: step-by-step skills Cline uses for specific jobs (`add-backend-command`, `connect-page-to-real-data`).

Install Cline from the VS Code Extensions view and add your own API key in its settings. Keep **Execute commands** unchecked so Cline asks before running terminal commands. Never commit API keys.
