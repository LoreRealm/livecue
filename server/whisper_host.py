#!/usr/bin/env python3
import json
import os
import socket
import struct
import subprocess
import sys
from urllib.parse import urlparse


def read_native_message():
    raw_len = sys.stdin.buffer.read(4)
    if not raw_len or len(raw_len) < 4:
        return None
    msg_len = struct.unpack("<I", raw_len)[0]
    data = sys.stdin.buffer.read(msg_len)
    if not data:
        return None
    return json.loads(data.decode("utf-8"))


def send_native_message(payload: dict):
    encoded = json.dumps(payload).encode("utf-8")
    sys.stdout.buffer.write(struct.pack("<I", len(encoded)))
    sys.stdout.buffer.write(encoded)
    sys.stdout.buffer.flush()


def is_port_open(host: str, port: int, timeout: float = 0.4) -> bool:
    try:
        with socket.create_connection((host, port), timeout=timeout):
            return True
    except OSError:
        return False


def start_whisper_server(host: str, port: int, server_dir: str):
    cmd = [
        sys.executable,
        "-m",
        "uvicorn",
        "server:app",
        "--host",
        host,
        "--port",
        str(port),
    ]
    kwargs = {
        "cwd": server_dir,
        "stdin": subprocess.DEVNULL,
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
    }
    if os.name == "nt":
        kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.DETACHED_PROCESS
    else:
        kwargs["start_new_session"] = True

    subprocess.Popen(cmd, **kwargs)


def main():
    msg = read_native_message()
    if not msg:
        return

    ws_url = msg.get("wsUrl") or "ws://127.0.0.1:8765"
    parsed = urlparse(ws_url)
    host = parsed.hostname or "127.0.0.1"
    port = parsed.port or 8765

    server_dir = os.path.abspath(os.path.dirname(__file__))
    if is_port_open(host, port):
        send_native_message({"ok": True, "alreadyRunning": True, "host": host, "port": port})
        return

    try:
        start_whisper_server(host, port, server_dir)
        send_native_message({"ok": True, "started": True, "host": host, "port": port})
    except Exception as exc:
        send_native_message({"ok": False, "error": str(exc)})


if __name__ == "__main__":
    main()
