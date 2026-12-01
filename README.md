# LiveCue

Low-overhead live caption overlay embedded directly in the Twitch video player for Firefox, backed by a local `faster-whisper` WebSocket server defaulting to the lightweight `tiny` (`int8`) model, with an experimental `wgpu` backend path (`server-wgpu/`).

## Requirements
- **Browser:** Mozilla Firefox 109 or newer.
- **Python:** Python 3.9+ with `pip` (`fastapi`, `uvicorn[standard]`, `faster-whisper`, `numpy`).
- **Model & Hardware:** Defaults to `faster-whisper` `tiny` (`int8` on CPU) for low memory usage and fast responses; first run downloads `tiny` weights (or uses cached weights).
- **Optional `wgpu` Backend:** Rust (`cargo`) + Vulkan / DirectX 12 / Metal capable GPU for `server-wgpu/`.

## Quick Setup (Recommended: `.venv` + `livecue.py`)
```bash
python -m venv .venv
# Windows: .venv\Scripts\activate
# Linux/macOS: source .venv/bin/activate
python livecue.py --install
python livecue.py --register-host
python livecue.py
```

Or on Windows, run `installer\quick_start.bat` for a double-clickable bootstrapper that creates `.venv`, installs dependencies, registers the native host, and starts the server.

## Load Extension in Firefox
1. Open `about:debugging` -> **This Firefox** -> **Load Temporary Add-on...** -> select `extension/manifest.json`.
2. Open a Twitch stream and click **Start Captions** in the player controls (or set a custom endpoint via **WS URL**).

## CLI Workflows
- **Default (`tiny`, `int8`, CPU):** `python livecue.py`
- **GPU / Higher Accuracy:** `python livecue.py --gpu --model small`
- **Domain Vocabulary Boost:** `python livecue.py --prompt "Twitch, VOD, clutch, rotate, flank"`
- **Package AMO Extension Zip:** `python livecue.py --pack-amo` (outputs `dist/livecue-firefox-amo.zip`)

## GitHub Actions Workflows
- `.github/workflows/ci.yml`: Compiles Python scripts, validates `manifest.json`, builds `dist/livecue-firefox-amo.zip`, and uploads the artifact.
- `.github/workflows/release.yml`: Builds `dist/livecue-firefox-amo.zip` and publishes a GitHub Release when a `v*` tag is pushed.

## License & Credits
- Licensed under the **MIT License** (`LICENSE`).
- Upstream credits are listed in `CREDITS.md`.
