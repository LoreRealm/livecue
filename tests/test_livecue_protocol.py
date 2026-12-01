import json
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def test_manifest_and_amo_package():
    manifest_path = ROOT / "extension" / "manifest.json"
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    assert data["manifest_version"] == 2
    assert data["name"] == "LiveCue"
    assert "web_accessible_resources" in data
    assert "pcm-worklet.js" in data["web_accessible_resources"]
    assert data.get("options_ui", {}).get("page") == "options.html"

    content_js = (ROOT / "extension" / "content.js").read_text(encoding="utf-8")
    assert "lc-player-scoped-caption" in content_js
    assert "targetParent.appendChild(captionEl)" in content_js
    assert "autoStartCaptions: true" in content_js

    amo_zip = ROOT / "dist" / "livecue-firefox-amo.zip"
    assert amo_zip.exists(), "Run `python livecue.py --pack-amo` before running package check"
    with zipfile.ZipFile(amo_zip, "r") as zf:
        names = set(zf.namelist())
        assert "manifest.json" in names
        assert "content.js" in names
        assert "background.js" in names
        assert "overlay.css" in names
        assert "pcm-worklet.js" in names
        assert "options.html" in names
        assert "options.js" in names
        assert not any(n.startswith("server/") or n == "livecue.py" for n in names)


if __name__ == "__main__":
    test_manifest_and_amo_package()
    print("Smoke test passed.")
