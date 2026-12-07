$ErrorActionPreference = "Stop"
Push-Location $PSScriptRoot
try {
    $py312 = (Get-Command py -ErrorAction SilentlyContinue)
    if ($py312) {
        & py -3.12 -c "import sys; raise SystemExit(sys.version_info < (3, 12))"
        if ($LASTEXITCODE) { throw "The Windows solver setup requires Python 3.12+." }
        & py -3.12 -m venv .venv
    } else {
        python -c "import sys; raise SystemExit(sys.version_info < (3, 12))"
        if ($LASTEXITCODE) { throw "The Windows solver setup requires Python 3.12+." }
        python -m venv .venv
    }
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    & .\.venv\Scripts\python.exe -m pip install -r requirements.txt
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
    & .\.venv\Scripts\python.exe -u -m uvicorn app:app --host 127.0.0.1 --port 8100
    exit $LASTEXITCODE
} finally {
    Pop-Location
}
