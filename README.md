# LiveCue

Real-time captions for Twitch streams and VODs powered by a local speech-to-text WebSocket server and a browser overlay.

## How It Works

LiveCue captures audio from the active Twitch video player in the browser and streams 16 kHz mono 16-bit PCM audio over WebSocket (`ws://127.0.0.1:8765` by default) to a local transcription server (`livecue.py` or a compatible WebSocket endpoint), displaying live transcript lines inside the player.

## Quick Start

1. **Start the local caption server**
   ```bash
   python livecue.py
