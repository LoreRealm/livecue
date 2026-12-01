import asyncio
import os
import numpy as np
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from faster_whisper import WhisperModel

SAMPLE_RATE = 16000
BYTES_PER_SAMPLE = 2
WINDOW_SECONDS = float(os.environ.get("WHISPER_WINDOW_SEC", "2.0"))
OVERLAP_SECONDS = float(os.environ.get("WHISPER_OVERLAP_SEC", "0.3"))
WINDOW_BYTES = int(SAMPLE_RATE * BYTES_PER_SAMPLE * WINDOW_SECONDS)
OVERLAP_BYTES = int(SAMPLE_RATE * BYTES_PER_SAMPLE * OVERLAP_SECONDS)

# Default to `tiny` + `int8` for minimal footprint and fast local execution
MODEL_SIZE = os.environ.get("WHISPER_MODEL", "tiny")
DEVICE = os.environ.get("WHISPER_DEVICE", "cpu")
COMPUTE_TYPE = os.environ.get("WHISPER_COMPUTE_TYPE", "int8")
INITIAL_PROMPT = os.environ.get("WHISPER_INITIAL_PROMPT", "").strip() or None

app = FastAPI()
model = WhisperModel(MODEL_SIZE, device=DEVICE, compute_type=COMPUTE_TYPE)


def transcribe_pcm_int16(pcm_bytes: bytes) -> str:
    audio_int16 = np.frombuffer(pcm_bytes, dtype=np.int16)
    if audio_int16.size == 0:
        return ""
    audio_float32 = audio_int16.astype(np.float32) / 32768.0

    rms = float(np.sqrt(np.mean(audio_float32 * audio_float32)))
    if rms < 0.004:
        return ""

    segments, _ = model.transcribe(
        audio_float32,
        language="en",
        vad_filter=True,
        beam_size=1,
        condition_on_previous_text=False,
        initial_prompt=INITIAL_PROMPT,
    )
    return " ".join(seg.text.strip() for seg in segments if seg.text.strip()).strip()


@app.websocket("/")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    loop = asyncio.get_running_loop()
    buffer = bytearray()

    try:
        while True:
            chunk = await websocket.receive_bytes()
            buffer.extend(chunk)

            if len(buffer) >= WINDOW_BYTES:
                pcm_slice = bytes(buffer)
                if OVERLAP_BYTES > 0 and len(buffer) > OVERLAP_BYTES:
                    del buffer[:-OVERLAP_BYTES]
                else:
                    buffer.clear()

                text = await loop.run_in_executor(None, transcribe_pcm_int16, pcm_slice)
                if text:
                    await websocket.send_json({"transcript": text})
    except WebSocketDisconnect:
        pass
