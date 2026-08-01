"""Small, environment-aware path configuration for the local viewer."""

from __future__ import annotations

import os
from pathlib import Path


PROJECT_ROOT = Path(__file__).resolve().parent.parent

_configured_content = os.environ.get("WHATSAPP_CONTENT_ROOT")
if _configured_content:
    CONTENT_ROOT = Path(_configured_content).expanduser()
    if not CONTENT_ROOT.is_absolute():
        CONTENT_ROOT = PROJECT_ROOT / CONTENT_ROOT
else:
    CONTENT_ROOT = PROJECT_ROOT / "content"

WEB_ROOT = PROJECT_ROOT / "web"
INDEX_PATH = CONTENT_ROOT / "archive_index.json"
SEARCH_INDEX_PATH = CONTENT_ROOT / "archive_search.sqlite3"


def content_path(*parts: str) -> Path:
    """Return a path below the configured archive content root."""

    return CONTENT_ROOT.joinpath(*parts)
