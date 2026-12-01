# Notes to Mozilla Add-ons Reviewers — LiveCue

## Overview
LiveCue embeds a live caption box (`#lc-caption-box`) and compact player controls (`#lc-controls`) on Twitch (`*://*.twitch.tv/*`) in Firefox 109+. When the user clicks **Start Captions**, the content script captures audio from the active `<video>` element via `captureStream()` and a 16 kHz `AudioWorklet` (`pcm-worklet.js`), converts samples to little-endian 16-bit PCM, and streams chunks over WebSocket to a local or user-configured server (default `ws://127.0.0.1:8765`).

## Permissions Justification
- `*://*.twitch.tv/*`: Required to mount the caption overlay and controls inside Twitch video players and access the player `<video>` stream.
- `storage`: Saves the user's configured WebSocket endpoint (`wsUrl`) in `browser.storage.local`.
- `nativeMessaging`: Sends `ENSURE_WHISPER_SERVER` to `twitch_live_captions_host` only on user click (**Start Captions**); if the native host is not installed, the extension falls back cleanly to connecting directly to `wsUrl` and displays an `Offline` status message without interrupting stream playback.
- `tabs`: Queries active tab information when `GET_ACTIVE_TAB_INFO` is requested.

## Reviewer Testing Steps
1. Install the add-on and open any live Twitch stream or VOD.
2. Start a compatible local WebSocket transcription server on `ws://127.0.0.1:8765` (such as `python livecue.py` using `faster-whisper` `tiny` `int8`), or point **WS URL** to a reachable endpoint.
3. Click **Start Captions** in the player controls and verify status transitions (`Connecting` -> `Live`) and caption updates (`{"transcript": "..."}`).
