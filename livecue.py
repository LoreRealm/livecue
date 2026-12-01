#!/usr/bin/env python3
import argparse
import os
import subprocess
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
SERVER_DIR = ROOT / "server"
EXT_DIR = ROOT / "extension"


def install_deps():
    print("Installing LiveCue dependencies: fastapi, uvicorn[standard], faster-whisper, numpy...")
    subprocess.run(
        [sys.executable, "-m", "pip", "install", "--upgrade", "fastapi", "uvicorn[standard]", "faster-whisper", "numpy"],
        check=True,
    )


def run_server(host: str, port: int, model: str, device: str, compute_type: str):
    env = os.environ.copy()
    env.setdefault("WHISPER_MODEL", model)
    env.setdefault("WHISPER_DEVICE", device)
    env.setdefault("WHISPER_COMPUTE_TYPE", compute_type)
    print(f"Starting LiveCue server on ws://{host}:{port} (model={env['WHISPER_MODEL']}, device={env['WHISPER_DEVICE']}, compute={env['WHISPER_COMPUTE_TYPE']})...")
    subprocess.run(
        [sys.executable, "-m", "uvicorn", "server:app", "--host", host, "--port", str(port)],
        cwd=str(SERVER_DIR),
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


def init_git(branch: str = "main"):
    subprocess.run(["git", "init", "-b", branch], cwd=str(ROOT), check=True)
    subprocess.run(["git", "add", "."], cwd=str(ROOT), check=True)
    subprocess.run(["git", "commit", "-m", "Initial commit: LiveCue"], cwd=str(ROOT), check=True)
    print(f"Initialized git repository on '{branch}' with initial commit.")


def main():
    parser = argparse.ArgumentParser(description="LiveCue CLI: install deps, run server, package AMO zip, or init git repo.")
    parser.add_argument("--install", action="store_true", help="Install required Python packages")
    parser.add_argument("--pack-amo", action="store_true", help="Build extension-only zip for Mozilla Add-ons (AMO)")
    parser.add_argument("--git-init", action="store_true", help="Initialize git repository and make initial commit")
    parser.add_argument("--branch", default="main", help="Git branch name for --git-init (default: main)")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--model", default="tiny")
    parser.add_argument("--device", default="cpu")
    parser.add_argument("--compute-type", default="int8")
    args = parser.parse_args()

    if args.install:
        install_deps()
    if args.pack_amo:
        package_amo(ROOT / "dist" / "livecue-firefox-amo.zip")
    if args.git_init:
        init_git(args.branch)
    if not args.install and not args.pack_amo and not args.git_init:
        run_server(args.host, args.port, args.model, args.device, args.compute_type)


if __name__ == "__main__":
    main()
