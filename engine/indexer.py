"""Generate the small browser-facing archive index."""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import Any, Mapping

if __package__ in {None, ""}:  # Allow `python3 engine/indexer.py` from the project root.
    import sys

    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from engine.config import CONTENT_ROOT
from engine.normalize import build_contact_index, contact_name, iter_normalized_messages, load_json
from engine.search import SEARCH_INDEX_NAME, SearchIndexBuilder


SPECIAL_CALL_JID = "000000000000000"
STATUS_JID = "status@broadcast"


def _relative(path: Path, root: Path) -> str:
    return path.relative_to(root).as_posix()


def _outer(payload: Mapping[str, Any]) -> tuple[str, Mapping[str, Any]]:
    for key, value in payload.items():
        if isinstance(value, Mapping):
            return str(key), value
    return "", {}


def _kind(jid: str, filename: str) -> str:
    if filename == "WhatsApp-Calls.json" or jid == SPECIAL_CALL_JID:
        return "calls"
    if filename == "statusbroadcast.json" or jid == STATUS_JID:
        return "status"
    if jid.endswith("@g.us"):
        return "group"
    if jid.endswith("@s.whatsapp.net"):
        return "direct"
    return "unknown"


def _timestamp_bounds(messages: Mapping[str, Any]) -> tuple[float | None, float | None]:
    values = []
    for record in messages.values():
        if isinstance(record, Mapping):
            try:
                values.append(float(record["timestamp"]))
            except (KeyError, TypeError, ValueError):
                pass
    return (min(values), max(values)) if values else (None, None)


def _display_name(jid: str, chat: Mapping[str, Any], contacts: Mapping[str, Any]) -> str:
    name = chat.get("name")
    if jid.endswith("@g.us") and isinstance(name, str) and name.strip():
        return name.strip()
    if jid.endswith("@s.whatsapp.net"):
        resolved = contact_name(contacts, jid)
        if resolved:
            return resolved
        return jid.split("@", 1)[0]
    return str(name).strip() if name else jid


def _source_dirs(content_root: Path) -> list[Path]:
    if not content_root.is_dir():
        return []
    root_json = [
        item
        for item in content_root.iterdir()
        if item.is_file() and item.suffix.lower() == ".json" and item.name != "archive_index.json"
    ]
    if root_json:
        return [content_root]
    return sorted(
        [item for item in content_root.iterdir() if item.is_dir() and not item.name.startswith(".")],
        key=lambda item: item.name.lower(),
    )


def _index_source(
    source_root: Path,
    content_root: Path,
    search_index: SearchIndexBuilder,
) -> dict[str, Any]:
    source_path = _relative(source_root, content_root) if source_root != content_root else "."
    source_id = source_path if source_path != "." else "root"
    contacts = build_contact_index(source_root / "WhatsApp" / "vCards")
    chats: list[dict[str, Any]] = []
    calls_meta = None
    status_meta = None

    for path in sorted(source_root.glob("*.json"), key=lambda item: item.name.lower()):
        if path.name == "archive_index.json":
            continue
        try:
            payload = load_json(path)
        except (OSError, json.JSONDecodeError):
            continue
        jid, chat = _outer(payload)
        category = _kind(jid, path.name)
        messages = chat.get("messages") if isinstance(chat.get("messages"), Mapping) else {}
        first, last = _timestamp_bounds(messages)
        relative_file = _relative(path, content_root)
        if category == "calls":
            calls_meta = {
                "file": relative_file,
                "message_count": len(messages),
                "first_timestamp": first,
                "last_timestamp": last,
            }
        elif category == "status":
            status_meta = {
                "file": relative_file,
                "message_count": len(messages),
                "first_timestamp": first,
                "last_timestamp": last,
            }
        elif category in {"direct", "group"}:
            display_name = _display_name(jid, chat, contacts)
            chats.append(
                {
                    "jid": jid,
                    "kind": category,
                    "name": display_name,
                    "file": relative_file,
                    "message_count": len(messages),
                    "first_timestamp": first,
                    "last_timestamp": last,
                }
            )
            search_index.add_messages(
                source_id,
                jid,
                display_name,
                category,
                iter_normalized_messages(
                    payload,
                    source_id,
                    jid,
                    contacts,
                    content_root,
                    source_path,
                ),
            )

    chats.sort(key=lambda item: (item["name"].casefold(), item["jid"]))
    return {
        "id": source_id,
        "name": source_root.name if source_root != content_root else "Archive",
        "path": source_path,
        "chat_count": len(chats),
        "has_calls": calls_meta is not None,
        "has_status": status_meta is not None,
        "contacts": contacts,
        "calls": calls_meta,
        "status": status_meta,
        "chats": chats,
    }


def build_index(content_root: str | Path = CONTENT_ROOT, output_path: str | Path | None = None) -> dict[str, Any]:
    """Scan source roots and write a compact index; return the index too."""

    root = Path(content_root).expanduser().resolve()
    output = Path(output_path).expanduser() if output_path else root / "archive_index.json"
    search_output = output.with_name(SEARCH_INDEX_NAME)
    with SearchIndexBuilder(search_output) as search_index:
        sources = [_index_source(source, root, search_index) for source in _source_dirs(root)]
    index = {"version": 1, "sources": sources}
    output.parent.mkdir(parents=True, exist_ok=True)
    with output.open("w", encoding="utf-8") as handle:
        json.dump(index, handle, ensure_ascii=False, separators=(",", ":"))
        handle.write("\n")
    return index


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--content-root", type=Path, default=CONTENT_ROOT)
    parser.add_argument("--output", type=Path, default=None)
    args = parser.parse_args()
    index = build_index(args.content_root, args.output)
    print(f"Indexed {sum(source['chat_count'] for source in index['sources'])} chats across {len(index['sources'])} source(s).")


if __name__ == "__main__":
    main()
