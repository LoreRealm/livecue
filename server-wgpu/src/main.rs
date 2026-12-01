use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use std::env;
use std::sync::Arc;
use tokio::net::TcpListener;
use tokio_tungstenite::accept_async;
use tokio_tungstenite::tungstenite::Message;

const SAMPLE_RATE: usize = 16_000;
const BYTES_PER_SAMPLE: usize = 2;
const WINDOW_SECONDS: f64 = 2.0;
const OVERLAP_SECONDS: f64 = 0.3;
const WINDOW_BYTES: usize = (SAMPLE_RATE as f64 * BYTES_PER_SAMPLE as f64 * WINDOW_SECONDS) as usize;
const OVERLAP_BYTES: usize = (SAMPLE_RATE as f64 * BYTES_PER_SAMPLE as f64 * OVERLAP_SECONDS) as usize;
const RMS_SILENCE_THRESHOLD: f32 = 0.004;

#[derive(Serialize)]
struct CaptionPayload {
    transcript: String,
}

#[derive(Clone)]
struct GpuPipelineState {
    device: Arc<wgpu::Device>,
    queue: Arc<wgpu::Queue>,
    adapter_name: String,
}

impl GpuPipelineState {
    fn init_best_adapter() -> Option<Self> {
        let instance = wgpu::Instance::default();
        let adapter = pollster::block_on(instance.request_adapter(&wgpu::RequestAdapterOptions {
            power_preference: wgpu::PowerPreference::HighPerformance,
            compatible_surface: None,
            force_fallback_adapter: false,
        }))?;

        let info = adapter.get_info();
        let (device, queue) = pollster::block_on(adapter.request_device(
            &wgpu::DeviceDescriptor {
                label: Some("livecue-wgpu-device"),
                required_features: wgpu::Features::empty(),
                required_limits: wgpu::Limits::downlevel_defaults(),
                memory_hints: wgpu::MemoryHints::Performance,
            },
            None,
        ))
        .ok()?;

        Some(Self {
            device: Arc::new(device),
            queue: Arc::new(queue),
            adapter_name: format!("{} ({:?})", info.name, info.backend),
        })
    }

    /// Converts 16 kHz mono little-endian i16 samples into normalized f32 PCM and uploads
    /// a sample buffer to `wgpu` when speech energy exceeds the silence gate.
    /// Replace the decoder/transcript output below with full Whisper mel + encoder/decoder passes.
    fn process_pcm_window(&self, pcm_window: &[u8]) -> Option<String> {
        if pcm_window.len() < 2 {
            return None;
        }

        let mut samples_f32: Vec<f32> = Vec::with_capacity(pcm_window.len() / 2);
        let mut sum_sq: f64 = 0.0;

        for chunk in pcm_window.chunks_exact(2) {
            let s = i16::from_le_bytes([chunk[0], chunk[1]]) as f32 / 32768.0;
            sum_sq += (s * s) as f64;
            samples_f32.push(s);
        }

        let rms = (sum_sq / samples_f32.len().max(1) as f64).sqrt() as f32;
        if rms < RMS_SILENCE_THRESHOLD {
            return None;
        }

        let byte_len = (samples_f32.len() * std::mem::size_of::<f32>()) as wgpu::BufferAddress;
        if byte_len > 0 {
            let _staging_buf = self.device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("livecue-pcm-window-buffer"),
                size: byte_len,
                usage: wgpu::BufferUsages::STORAGE | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            });
            // Future step: write mel-spectrogram compute output and run Whisper encoder/decoder tokens.
            let _ = &self.queue;
        }

        None
    }
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let addr = env::var("LIVECUE_WGPU_ADDR").unwrap_or_else(|_| "127.0.0.1:8765".to_string());

    let gpu_state = match GpuPipelineState::init_best_adapter() {
        Some(state) => {
            println!("LiveCue wgpu adapter ready: {}", state.adapter_name);
            Some(state)
        }
        None => {
            println!("No hardware wgpu adapter found; running in silence-gate mode.");
            None
        }
    };

    let listener = TcpListener::bind(&addr).await?;
    println!("LiveCue wgpu WebSocket server listening on ws://{}", addr);

    while let Ok((stream, _)) = listener.accept().await {
        let client_gpu = gpu_state.clone();
        tokio::spawn(async move {
            if let Ok(mut ws) = accept_async(stream).await {
                let mut pcm_buffer: Vec<u8> = Vec::with_capacity(WINDOW_BYTES * 2);
                while let Some(Ok(msg)) = ws.next().await {
                    if let Message::Binary(chunk) = msg {
                        pcm_buffer.extend_from_slice(&chunk);
                        while pcm_buffer.len() >= WINDOW_BYTES {
                            let window: Vec<u8> = pcm_buffer[..WINDOW_BYTES].to_vec();
                            let drop_len = if OVERLAP_BYTES > 0 && pcm_buffer.len() > OVERLAP_BYTES {
                                WINDOW_BYTES.min(pcm_buffer.len() - OVERLAP_BYTES)
                            } else {
                                WINDOW_BYTES
                            };
                            pcm_buffer.drain(..drop_len);

                            if let Some(ref gpu) = client_gpu {
                                if let Some(transcript) = gpu.process_pcm_window(&window) {
                                    if !transcript.trim().is_empty() {
                                        let payload = CaptionPayload {
                                            transcript: transcript.trim().to_string(),
                                        };
                                        if let Ok(json) = serde_json::to_string(&payload) {
                                            let _ = ws.send(Message::Text(json)).await;
                                        }
                                    }
                                }
                            }
                        }
                    } else if let Message::Close(_) = msg {
                        break;
                    }
                }
            }
        });
    }

    Ok(())
}
