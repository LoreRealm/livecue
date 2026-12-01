# LiveCue `wgpu` Backend Scaffold

Starter WebSocket server in Rust (`tokio` + `tokio-tungstenite` + `wgpu`) matching LiveCue's `ws://127.0.0.1:8765` binary PCM -> JSON `{"transcript": "..."}` contract.

## Run
```bash
cargo run --manifest-path server-wgpu/Cargo.toml
```
