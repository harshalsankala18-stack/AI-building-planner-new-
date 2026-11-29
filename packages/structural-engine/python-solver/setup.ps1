$ErrorActionPreference = "Stop"
Push-Location $PSScriptRoot
try {
    python -c "import sys; raise SystemExit(sys.version_info[:2] != (3, 11))"
    if ($LASTEXITCODE) { throw "The Windows solver setup requires Python 3.11." }
    python -m venv .venv
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    & .\.venv\Scripts\python.exe -m pip install -r requirements.txt
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    & .\.venv\Scripts\python.exe -m uvicorn frame_service:app --host 127.0.0.1 --port 8100
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
