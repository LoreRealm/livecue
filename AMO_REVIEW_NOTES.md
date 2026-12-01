# Notes to Mozilla Add-ons Reviewers — LiveCue

## Overview
LiveCue adds a player-embedded live caption overlay and toggle controls on Twitch (`*://*.twitch.tv/*`) for Firefox 109+. Audio from the active `<video>` element is captured via `captureStream()` and a 16 kHz `AudioWorklet` (`pcm-worklet.js`), converted to 16-bit PCM, and streamed over WebSocket to a local or user-configured server (default `ws://127.0.0.1:8765`).

## Permissions Justification
- `*://*.twitch.tv/*`: Required to inject the caption box (`#lc-caption-box`) and control overlay (`#lc-controls`) into Twitch video players and capture stream audio.
- `storage`: Persists the user's preferred WebSocket URL (`wsUrl`) in `browser.storage.local`.
- `nativeMessaging`: Optional helper in `background.js` (`ENSURE_WHISPER_SERVER`) that messages `twitch_live_captions_host` only when the user clicks **Start Captions**; if no native host is registered, the content script falls back cleanly to connecting directly to `wsUrl` and displays status feedback (`Offline` / connection retry) without breaking playback.
- `tabs`: Queries active tab metadata when requested (`GET_ACTIVE_TAB_INFO`).

## Source & Build Notes
- All extension files (`manifest.json`, `background.js`, `content.js`, `overlay.css`, `pcm-worklet.js`) are unminified, human-readable source files with no remote code execution or `eval`.
- Local transcription server code (`server/server.py`, `livecue.py`) runs outside the browser extension and is documented in `README.md`.
