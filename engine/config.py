"""Paths for the local viewer."""

from __future__ import annotations

import os
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent
CONTENT_ROOT = (PROJECT_ROOT / os.environ.get("WHATSAPP_CONTENT_ROOT", "content")).expanduser()
WEB_ROOT = PROJECT_ROOT / "web"
ARCHIVE_NAME = "archive.sqlite3"
