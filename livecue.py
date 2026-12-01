#!/usr/bin/env python3
import argparse
import json
import os
import platform
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SERVER_DIR = ROOT / "server"
WGPU_DIR = ROOT / "server-wgpu"
EXT_DIR = ROOT / "extension"
HOST_NAME = "twitch_live_captions_host"
EXT_ID = "livecue@local.dev"


def install_deps():
    print("Installing LiveCue dependencies: fastapi, uvicorn[standard], faster-whisper, numpy...")
    subprocess.run(
        [sys.executable, "-m", "pip", "install", "--upgrade", "fastapi", "uvicorn[standard]", "faster-whisper", "numpy"],
        check=True,
    )


def register_native_host():
    host_script = SERVER_DIR / "whisper_host.py"
    system = platform.system()

    if system == "Windows":
        import winreg

        wrapper_bat = SERVER_DIR / "run_host.bat"
        bat_lines = ["@echo off", f'"{sys.executable}" "{host_script}" %*']
        wrapper_bat.write_text("\r\n".join(bat_lines) + "\r\n", encoding="ascii")
        manifest_path = SERVER_DIR / f"{HOST_NAME}.json"
        manifest_obj = {
            "name": HOST_NAME,
            "description": "Starts local Whisper WebSocket server for LiveCue",
            "path": str(wrapper_bat),
            "type": "stdio",
            "allowed_extensions": [EXT_ID],
        }
        manifest_path.write_text(json.dumps(manifest_obj, indent=2), encoding="utf-8")
        reg_key_path = rf"Software\Mozilla\NativeMessagingHosts\{HOST_NAME}"
        with winreg.CreateKey(winreg.HKEY_CURRENT_USER, reg_key_path) as key:
            winreg.SetValueEx(key, "", 0, winreg.REG_SZ, str(manifest_path))
        print(f"Registered Windows native messaging host: {manifest_path}")
    else:
        target_dir = Path.home() / ".mozilla" / "native-messaging-hosts"
        target_dir.mkdir(parents=True, exist_ok=True)
        manifest_path = target_dir / f"{HOST_NAME}.json"
        manifest_obj = {
            "name": HOST_NAME,
            "description": "Starts local Whisper WebSocket server for LiveCue",
            "path": str(host_script),
            "type": "stdio",
            "allowed_extensions": [EXT_ID],
        }
        manifest_path.write_text(json.dumps(manifest_obj, indent=2), encoding="utf-8")
        print(f"Registered native messaging host: {manifest_path}")


def run_whisper_server(
    host: str,
    port: int,
    model: str,
    device: str,
    compute_type: str,
    initial_prompt: str = "",
):
    env = os.environ.copy()
    env.setdefault("WHISPER_MODEL", model)
    env.setdefault("WHISPER_DEVICE", device)
    env.setdefault("WHISPER_COMPUTE_TYPE", compute_type)
    if initial_prompt:
        env["WHISPER_INITIAL_PROMPT"] = initial_prompt
    print(
        f"Starting LiveCue faster-whisper server on ws://{host}:{port} "
        f"(model={env['WHISPER_MODEL']}, device={env['WHISPER_DEVICE']}, compute={env['WHISPER_COMPUTE_TYPE']})..."
    )
    subprocess.run(
        [sys.executable, "-m", "uvicorn", "server:app", "--host", host, "--port", str(port)],
        cwd=str(SERVER_DIR),
        env=env,
        check=True,
    )


def run_wgpu_server(host: str, port: int):
    env = os.environ.copy()
    env["LIVECUE_WGPU_ADDR"] = f"{host}:{port}"
    print(f"Starting LiveCue wgpu server on ws://{host}:{port}...")
    subprocess.run(
        ["cargo", "run", "--manifest-path", str(WGPU_DIR / "Cargo.toml")],
        env=env,
        check=True,
    )


def package_amo(out_zip: Path):
    out_zip.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(out_zip, "w", zipfile.ZIP_DEFLATED) as zf:
        for file_path in sorted(EXT_DIR.rglob("*")):
            if file_path.is_file():
                zf.write(file_path, arcname=str(file_path.relative_to(EXT_DIR)))
    print(f"Built AMO extension archive: {out_zip}")


def main():
    parser = argparse.ArgumentParser(description="LiveCue CLI")
    parser.add_argument("--install", action="store_true", help="Install required Python packages")
    parser.add_argument("--register-host", action="store_true", help="Register Firefox native messaging host")
    parser.add_argument("--pack-amo", action="store_true", help="Build extension-only zip for Mozilla Add-ons (AMO)")
    parser.add_argument("--backend", choices=["whisper", "wgpu"], default="whisper", help="Transcription backend")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--model", default="tiny")
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--compute-type", default="int8")
    parser.add_argument("--gpu", action="store_true", help="Shortcut for --device cuda --compute-type float16")
    parser.add_argument("--prompt", default="", help="Optional initial_prompt for domain vocabulary")
    args = parser.parse_args()

    device = "cuda" if args.gpu else args.device
    compute_type = "float16" if args.gpu and args.compute_type == "int8" else args.compute_type

    did_action = False
    if args.install:
        install_deps()
        did_action = True
    if args.register_host:
        register_native_host()
        did_action = True
    if args.pack_amo:
        package_amo(ROOT / "dist" / "livecue-firefox-amo.zip")
        did_action = True
    if not did_action:
        if args.backend == "wgpu":
            run_wgpu_server(args.host, args.port)
        else:
            run_whisper_server(args.host, args.port, args.model, device, compute_type, args.prompt)


if __name__ == "__main__":
    main()
