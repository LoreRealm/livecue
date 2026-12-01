use serde::Serialize;
use std::env;
use tokio::net::TcpListener;
use tokio_tungstenite::accept_async;
use tokio_tungstenite::tungstenite::Message;

#[derive(Serialize)]
struct CaptionPayload {
    transcript: String,
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let addr = env::var("LIVECUE_WGPU_ADDR").unwrap_or_else(|_| "127.0.0.1:8765".to_string());

    // Initialize wgpu adapter early to verify GPU availability across Vulkan / DX12 / Metal
    let instance = wgpu::Instance::default();
    let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
        power_preference: wgpu::PowerPreference::LowPower,
        compatible_surface: None,
        force_fallback_adapter: false,
    }));

    match adapter {
        Some(info) => println!("LiveCue wgpu adapter ready: {:?}", info.get_info().name),
        None => println!("No hardware wgpu adapter found; falling back to software/CPU pipeline."),
    }

    let listener = TcpListener::bind(&addr).await?;
    println!("LiveCue wgpu WebSocket server listening on ws://{}", addr);

    while let Ok((stream, _)) = listener.accept().await {
        tokio::spawn(async move {
            if let Ok(mut ws) = accept_async(stream).await {
                let mut pcm_bytes: Vec<u8> = Vec::new();
                while let Some(Ok(msg)) = ws.next().await {
                    if let Message::Binary(chunk) = msg {
                        pcm_bytes.extend_from_slice(&chunk);
                        if pcm_bytes.len() >= 64_000 {
                            pcm_bytes.clear();
                            let payload = CaptionPayload {
                                transcript: String::new(),
                            };
                            if let Ok(json) = serde_json::to_string(&payload) {
                                let _ = ws.send(Message::Text(json)).await;
                            }
                        }
                    }
                }
            }
        });
    }

    Ok(())
}
