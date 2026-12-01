$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
Set-Location $Root

python -m py_compile livecue.py server/server.py server/whisper_host.py
python livecue.py --pack-amo
python tests/test_livecue_protocol.py
