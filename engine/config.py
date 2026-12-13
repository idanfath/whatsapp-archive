"""Paths for the local viewer."""

from __future__ import annotations

import os
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
CONTENT_ROOT = (PROJECT_ROOT / os.environ.get("WHATSAPP_CONTENT_ROOT", "content")).expanduser()
WEB_ROOT = PROJECT_ROOT / "web"
ARCHIVE_NAME = "archive.sqlite3"
SCHEMA_VERSION = "4"


def find_profiles(content_root: Path) -> list[Path]:
    """Return every content/<profile> folder that holds backups or an imported archive."""

    if not content_root.is_dir():
        return []
    return sorted(p for p in content_root.iterdir() if p.is_dir() and not p.name.startswith(".")
                  and ((p / ARCHIVE_NAME).is_file() or any(p.glob("*/WhatsApp"))))
