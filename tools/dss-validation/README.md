# DSS 6 / 7 validation (pydsstools)

`validate_dss.py` checks that pydsstools 3.1.0 can read the client DSS files before we build
the importer. It is read-only, standalone (no repo imports), and writes only a JSON report.

## Windows steps

1. Work on **copies** of the files, not the originals (the script also verifies each file's
   SHA-256 is unchanged after reading).
2. Install Python 3.9–3.13 (64-bit), then in PowerShell:

   ```powershell
   py -3 -m venv dss-venv
   .\dss-venv\Scripts\Activate.ps1
   python -m pip install pydsstools==3.1.0
   ```

3. Run against the three client files:

   ```powershell
   python tools\dss-validation\validate_dss.py `
     C:\copies\DCR2023_DV_9.3.1_v2a_Danube_Adj_v1.8.dss `
     C:\copies\CVGroundwaterBudget.dss `
     C:\copies\CVGroundwaterOut.dss `
     --sample 25 --report dss-validation-report.json
   ```

4. Also run the DSS 7 fixture as a control (compares values, dates and units to the reference):

   ```powershell
   python tools\dss-validation\validate_dss.py `
     frontend\src\features\variableSearch\dss\fixtures\calsim_sample.dss `
     --reference frontend\src\features\variableSearch\dss\fixtures\calsim_sample.json
   ```

5. Send back the console output and `dss-validation-report.json`.

Exit code 0 means every file passed. Use `--no-hash` to skip hashing the 300 MB file.

## What to look for

- `header version` must equal `pydsstools version` (6 for the client files, 7 for the fixture).
- Catalog: record and series counts, monthly series count, and `non-time-series` count.
- `ms/series` and the estimated full-import time.
- Timestamp check, per data type. Midnight timestamps on `PER-AVER`/`PER-CUM` are period ends,
  so the shifted date (24:00 of the previous day) should be a month end for monthly series
  (`shifted_is_month_end` equals `points`, `plain_is_month_end` is 0). `INST-*` types are
  not shifted unless they sit at midnight. Please send any data type where neither
  interpretation gives month ends.
- `units sampled`, and any `READ FAILURE` entries.

## Known results outside Windows

pydsstools 3.1.0 has no macOS wheel, and on Linux x86_64 it opens DSS 7 only. DSS 6 files fail
with `DSS6 not supported in Mac and Linux`; the script reports this as an actionable error.
