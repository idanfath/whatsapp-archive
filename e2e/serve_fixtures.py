"""Serve a generated, redacted fixture archive for Playwright tests."""

from __future__ import annotations

import argparse
import base64
import json
import shutil
import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from engine.indexer import build_index
from engine.server import make_server


TINY_PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)


def record(*, timestamp: float, key_id: str, data: str | None, message_type: int | None, media: bool = False, mime: str | None = None, thumb: str | None = None) -> dict:
    return {
        "from_me": False,
        "timestamp": timestamp,
        "time": "00:00",
        "media": media,
        "key_id": key_id,
        "meta": False,
        "data": data,
        "sender": "555",
        "safe": True,
        "mime": mime,
        "message_type": message_type,
        "received_timestamp": None,
        "read_timestamp": None,
        "reply": None,
        "quoted_data": None,
        "caption": None,
        "thumb": thumb,
        "sticker": False,
        "reactions": {},
    }


def prepare(root: Path) -> None:
    fixture = Path(__file__).resolve().parent.parent / "tests" / "fixtures" / "source"
    first = root / "Fixture One"
    second = root / "Fixture Two"
    shutil.copytree(fixture, first)
    shutil.copytree(fixture, second)

    media_root = first / "WhatsApp" / "Media"
    image_dir = media_root / "WhatsApp Images"
    video_dir = media_root / "WhatsApp Video"
    audio_dir = media_root / "WhatsApp Audio"
    document_dir = media_root / "WhatsApp Documents"
    thumb_dir = first / "WhatsApp" / "thumbnails"
    for directory in (image_dir, video_dir, audio_dir, document_dir, thumb_dir):
        directory.mkdir(parents=True, exist_ok=True)
    (image_dir / "photo.png").write_bytes(TINY_PNG)
    (video_dir / "clip.mp4").write_bytes(b"fixture video")
    (audio_dir / "note.opus").write_bytes(b"fixture audio")
    (document_dir / "document.pdf").write_bytes(b"fixture document")
    (thumb_dir / "photo.png").write_bytes(TINY_PNG)
    (thumb_dir / "clip.png").write_bytes(TINY_PNG)

    group_file = first / "filename-does-not-matter.json"
    payload = json.loads(group_file.read_text())
    group = next(iter(payload.values()))
    messages = group["messages"]
    messages.update({
        "image": record(timestamp=10, key_id="fixture-image", data="WhatsApp/Media/WhatsApp Images/photo.png", message_type=1, media=True, mime="image/png", thumb="WhatsApp/thumbnails/photo.png"),
        "video": record(timestamp=11, key_id="fixture-video", data="WhatsApp/Media/WhatsApp Video/clip.mp4", message_type=3, media=True, mime="video/mp4", thumb="WhatsApp/thumbnails/clip.png"),
        "audio": record(timestamp=12, key_id="fixture-audio", data="WhatsApp/Media/WhatsApp Audio/note.opus", message_type=2, media=True, mime="audio/ogg"),
        "document": record(timestamp=13, key_id="fixture-document", data="WhatsApp/Media/WhatsApp Documents/document.pdf", message_type=9, media=True, mime="application/pdf"),
        "cards": record(timestamp=14, key_id="fixture-cards", data='Cards <a href="WhatsApp/vCards/contact.vcf">Available</a><a href="WhatsApp/vCards/missing.vcf">Missing</a>', message_type=4, mime="text/x-vcard"),
    })
    for index in range(325):
        messages[f"synthetic-{index}"] = record(
            timestamp=1_700_000_000 + index * 86_400,
            key_id=f"synthetic-{index}",
            data=f"fixture message {index}",
            message_type=0,
        )
    group_file.write_text(json.dumps(payload))

    calls_file = second / "WhatsApp-Calls.json"
    calls_payload = json.loads(calls_file.read_text())
    calls_root = next(iter(calls_payload.values()))
    calls_root["messages"]["2"] = record(
        timestamp=6,
        key_id="call:2",
        data="Incoming voice call from 123",
        message_type=None,
    )
    calls_file.write_text(json.dumps(calls_payload))

    build_index(root)


parser = argparse.ArgumentParser()
parser.add_argument("--port", type=int, default=8767)
args = parser.parse_args()

with tempfile.TemporaryDirectory(prefix="whatsapp-viewer-e2e-") as temporary:
    content_root = Path(temporary)
    prepare(content_root)
    server = make_server("127.0.0.1", args.port, content_root=content_root)
    try:
        server.serve_forever()
    finally:
        server.server_close()
