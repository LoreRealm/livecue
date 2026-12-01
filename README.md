# LiveCue

Low-overhead live caption overlay embedded directly in the Twitch video player for Firefox, powered by a local `faster-whisper` WebSocket server defaulting to the lightweight `tiny` (`int8`) model.

## Requirements
- **Browser:** Mozilla Firefox 109 or newer.
- **Python:** Python 3.9+ with `pip` (`fastapi`, `uvicorn[standard]`, `faster-whisper`, `numpy`).
- **Model & Hardware:** Defaults to `faster-whisper` `tiny` (`int8` on CPU) for low memory usage and fast responses; requires internet access on first run to download the `tiny` model weights (or pre-cached weights), plus free disk/RAM/CPU headroom alongside Firefox.
- **Network:** Localhost WebSocket (`ws://127.0.0.1:8765`) or a reachable WebSocket endpoint configured via **WS URL**.

## Minimal Setup & Run
1. **Install dependencies & start the local server:**
   ```bash
   python livecue.py --install
   python livecue.py
   ```
   *(On Windows PowerShell, you can also run `.\setup.ps1` and `.\run_server.ps1`.)*
2. **Load the extension in Firefox:**
   - Open `about:debugging` -> **This Firefox** -> **Load Temporary Add-on...** -> select `extension/manifest.json`.
3. **Start captioning on Twitch:**
   - Open any Twitch stream, look for the **LiveCue** status badge + **Start Captions** / **WS URL** buttons in the player controls, and click **Start Captions**.

## Push to Git
```bash
python livecue.py --git-init
git remote add origin <YOUR_GIT_REMOTE_URL>
git push -u origin main
```

## Packaging for Mozilla Add-ons (AMO)
- Run `python livecue.py --pack-amo` to build `dist/livecue-firefox-amo.zip` containing only `extension/` files with readable, unminified source code.
- End users still need the local Python server installed (or a reachable WebSocket server) since AMO signs the browser add-on rather than hosting Python transcription backends.

## License & Credits
- Licensed under the **MIT License** (`LICENSE`).
- Upstream credits and acknowledgments are listed in `CREDITS.md`.
