#!/bin/bash
set -euo pipefail

project_root=$(cd "$(dirname "$0")/../.." && pwd)
runtime_dir="${CALSIM_DATA_DIR:-$project_root/.calsim-data.local}/dss-runtime"
jar_name=hec-dss-migrator-1.4.0.jar
jar_sha256=649c152f17f0299b70c653cb5e01878c42e6d465ddb2edc854a08b087056bdb3

if [[ $# -ne 1 ]]; then
    printf 'Usage: bash %s /path/to/vortex-ui.app\n' "$0" >&2
    exit 1
fi

migrator=$1
if [[ -d "$migrator" ]]; then
    migrator="$migrator/Contents/app/$jar_name"
fi
if [[ ! -f "$migrator" ]] || [[ $(shasum -a 256 < "$migrator" | cut -d ' ' -f 1) != "$jar_sha256" ]]; then
    printf 'Choose the HEC migrator JAR from the official Vortex 1.0.0 Mac release.\n' >&2
    exit 1
fi

if ! python3 -c 'import platform, sys; sys.exit(not (sys.platform == "darwin" and platform.machine() == "arm64" and sys.version_info >= (3, 10)))'; then
    printf 'This setup requires Apple Silicon Python 3.10 or newer on macOS.\n' >&2
    exit 1
fi

if ! jdk_home=$(/usr/libexec/java_home -F -a x86_64 -v 17) ||
   ! /usr/bin/arch -x86_64 "$jdk_home/bin/java" -version >/dev/null 2>&1; then
    printf 'Install an Intel (x86_64) JDK 17 and Rosetta to use the HEC DSS 6 migrator.\n' >&2
    exit 1
fi

mkdir -p "$runtime_dir"
python3 -m venv "$runtime_dir/venv"
"$runtime_dir/venv/bin/python3" -m pip install --only-binary=:all: -r "$project_root/backend/requirements.txt"
install -m 644 "$migrator" "$runtime_dir/hec-dss-migrator.jar"
printf 'CalSim DSS support is ready. Start the Electron desktop app from frontend.\n'
