"""Normalize exporter-specific WhatsApp records at one boundary.

The exporter stores messages in a mapping rather than a list and uses a mix of
numeric types, HTML snippets, sentinel strings, and bare sender IDs.  This
module keeps those quirks out of the viewer and deliberately retains raw
fields for records whose meaning is not known.
"""

from __future__ import annotations

import html
import json
import re
from pathlib import Path
from typing import Any, Iterable, Mapping


MISSING_MEDIA = "The media is missing"
DELETED_TEXT = "Message deleted"

_PATH_PREFIX = "WhatsApp/"
_VCARD_HREF_RE = re.compile(r"href=[\"']([^\"']+\.vcf)[\"']", re.IGNORECASE)
_TAG_RE = re.compile(r"<[^>]+>")
_WHITESPACE_RE = re.compile(r"[ \t]+")

_KNOWN_MEDIA_TYPES = {
    1: "image",
    2: "audio",
    3: "video",
    9: "document",
    13: "video",
    20: "sticker",
    42: "unknown",
    43: "unknown",
    57: "image",
    81: "video",
    82: "unknown",
}


def _unfold_vcard(text: str) -> str:
    return re.sub(r"\r?\n[ \t]", "", text.replace("\r\n", "\n").replace("\r", "\n"))


def _property_value(lines: Iterable[str], name: str) -> str | None:
    pattern = re.compile(rf"^{re.escape(name)}(?:;[^:]*)?:(.*)$", re.IGNORECASE)
    for line in lines:
        match = pattern.match(line.strip())
        if match:
            return match.group(1).strip()
    return None


def _numeric_id(value: str | None) -> str | None:
    if not value:
        return None
    match = re.search(r"waid[=:]([0-9]+)", value, re.IGNORECASE)
    if match:
        return match.group(1)
    digits = re.sub(r"\D", "", value)
    return digits or None


def _contact_keys(lines: list[str]) -> set[str]:
    keys: set[str] = set()
    for line in lines:
        lowered = line.lower()
        if lowered.startswith("tel") or "waid=" in lowered:
            identifier = _numeric_id(line)
            if identifier:
                keys.update({identifier, f"{identifier}@s.whatsapp.net"})
        if lowered.startswith("x-wa-lid"):
            value = line.split(":", 1)[1].strip() if ":" in line else ""
            if value:
                keys.add(value)
    return keys


def build_contact_index(vcard_root: str | Path) -> dict[str, dict[str, Any]]:
    """Build a deterministic ID -> contact map while retaining duplicate cards."""

    root = Path(vcard_root)
    if not root.is_dir():
        return {}

    source_root = root.parent.parent
    contacts: dict[str, dict[str, Any]] = {}
    for path in sorted(root.glob("*.vcf"), key=lambda item: item.name.lower()):
        try:
            lines = _unfold_vcard(path.read_text(encoding="utf-8", errors="ignore")).splitlines()
        except OSError:
            continue
        name = _property_value(lines, "FN") or _property_value(lines, "N")
        if not name:
            continue
        try:
            relative = path.relative_to(source_root).as_posix()
        except ValueError:
            relative = path.name
        entry = {"name": name.strip(), "file": relative}
        for key in sorted(_contact_keys(lines)):
            bucket = contacts.setdefault(key, {"primary": entry, "aliases": []})
            if bucket["primary"] != entry and entry not in bucket["aliases"]:
                bucket["aliases"].append(entry)
    return contacts


def contact_entry(contacts: Mapping[str, Any] | None, raw_id: Any) -> Mapping[str, Any] | None:
    if not contacts or raw_id is None:
        return None
    value = str(raw_id)
    candidates = [value]
    if "@" not in value and value.isdigit():
        candidates.append(f"{value}@s.whatsapp.net")
    if value.endswith("@s.whatsapp.net"):
        candidates.append(value.split("@", 1)[0])
    for candidate in candidates:
        entry = contacts.get(candidate)
        if entry:
            if isinstance(entry, str):
                return {"name": entry}
            if "primary" in entry:
                primary = entry.get("primary")
                if isinstance(primary, Mapping):
                    return primary
            return entry
    return None


def contact_name(contacts: Mapping[str, Any] | None, raw_id: Any) -> str | None:
    entry = contact_entry(contacts, raw_id)
    return str(entry["name"]) if entry and entry.get("name") else None


def _as_mapping(value: Any) -> Mapping[str, Any]:
    return value if isinstance(value, Mapping) else {}


def _outer_chat(payload: Mapping[str, Any], jid: str | None = None) -> tuple[str, Mapping[str, Any]]:
    if jid and isinstance(payload.get(jid), Mapping):
        return jid, payload[jid]
    for key, value in payload.items():
        if isinstance(value, Mapping):
            return str(key), value
    return jid or "", {}


def _timestamp(value: Any) -> float | None:
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def _is_path(value: Any) -> bool:
    return isinstance(value, str) and value.replace("\\", "/").lstrip("./").startswith(_PATH_PREFIX)


def _relative_path(value: str) -> str:
    normalized = value.replace("\\", "/")
    while normalized.startswith("./"):
        normalized = normalized[2:]
    return normalized


def _source_prefix(source_path: str | Path | None) -> str:
    if not source_path or str(source_path) == ".":
        return ""
    return str(source_path).replace("\\", "/").strip("/")


def _source_url_path(path: str | None, source_path: str | Path | None) -> str | None:
    if not path:
        return None
    prefix = _source_prefix(source_path)
    return f"{prefix}/{path}" if prefix else path


def strip_html(value: str) -> str:
    value = re.sub(r"<br\s*/?>", "\n", value, flags=re.IGNORECASE)
    value = _TAG_RE.sub("", value)
    value = html.unescape(value)
    return _WHITESPACE_RE.sub(" ", value).strip()


def _media_kind(raw_type: int | None, mime: str | None, path: str | None, sticker: bool) -> str:
    if sticker or raw_type == 20 or (path and path.lower().endswith(".webp")):
        return "sticker"
    if mime:
        if mime.startswith("image/"):
            return "image"
        if mime.startswith("video/"):
            return "video"
        if mime.startswith("audio/"):
            return "audio"
    if raw_type in _KNOWN_MEDIA_TYPES:
        return _KNOWN_MEDIA_TYPES[raw_type]
    if path:
        suffix = Path(path).suffix.lower()
        if suffix in {".jpg", ".jpeg", ".png", ".gif", ".heic", ".webp"}:
            return "image"
        if suffix in {".mp4", ".3gp", ".mkv", ".mov"}:
            return "video"
        if suffix in {".opus", ".ogg", ".m4a", ".mp3", ".aac", ".wav"}:
            return "audio"
    return "document" if raw_type == 9 else "unknown"


def _attachment(
    record: Mapping[str, Any],
    raw_type: int | None,
    content_root: Path | None,
    source_path: str | Path | None,
) -> dict[str, Any] | None:
    data = record.get("data")
    mime = record.get("mime") if isinstance(record.get("mime"), str) else None
    sticker = bool(record.get("sticker"))
    missing = data == MISSING_MEDIA
    path = _relative_path(data) if _is_path(data) else None
    paths = [path] if path else []
    source_prefix = _source_prefix(source_path)
    source_root = content_root / source_prefix if content_root and source_prefix else content_root
    if raw_type in {4, 14} or (mime and mime == "text/x-vcard"):
        paths = [_relative_path(item) for item in _VCARD_HREF_RE.findall(data or "")]
        if not paths and path:
            paths = [path]
        if paths:
            cards = []
            for item in paths:
                exists = bool((source_root / item).is_file()) if source_root else None
                cards.append({
                    "path": item,
                    "url": _source_url_path(item, source_path),
                    "exists": exists,
                })
            known = [card["exists"] for card in cards if card["exists"] is not None]
            return {
                "kind": "contact",
                "path": paths[0],
                "paths": paths,
                "url": _source_url_path(paths[0], source_path),
                "urls": [_source_url_path(item, source_path) for item in paths],
                "cards": cards,
                "mime": mime,
                "thumbnail": None,
                "missing": bool(known) and not any(known),
                "exists": all(known) if known else None,
            }
        return {
            "kind": "contact",
            "path": None,
            "paths": [],
            "url": None,
            "urls": [],
            "cards": [],
            "mime": mime,
            "thumbnail": None,
            "missing": False,
        }

    media = bool(record.get("media")) or raw_type in _KNOWN_MEDIA_TYPES
    if not path and not (missing and media):
        return None
    thumb = record.get("thumb") if _is_path(record.get("thumb")) else None
    kind = _media_kind(raw_type, mime, path, sticker)
    exists = (bool((source_root / path).is_file()) if source_root and path else None)
    return {
        "kind": kind,
        "path": path,
        "paths": [path] if path else [],
        "url": _source_url_path(path, source_path),
        "urls": [_source_url_path(path, source_path)] if path else [],
        "mime": mime,
        "thumbnail": _relative_path(thumb) if thumb else None,
        "thumbnail_url": _source_url_path(_relative_path(thumb) if thumb else None, source_path),
        "missing": missing or (bool(path) and source_root is not None and not exists),
        "exists": exists,
    }


def _reactions(record: Mapping[str, Any], contacts: Mapping[str, Any] | None) -> list[dict[str, Any]]:
    raw = record.get("reactions")
    if not isinstance(raw, Mapping):
        return []
    result = []
    for reactor, emoji in raw.items():
        result.append(
            {
                "id": str(reactor),
                "name": contact_name(contacts, reactor) or str(reactor),
                "emoji": str(emoji),
            }
        )
    return result


def _kind(raw_type: int | None, record: Mapping[str, Any], attachment: Mapping[str, Any] | None) -> str:
    data = record.get("data")
    if isinstance(data, str) and data.strip().lower() == DELETED_TEXT.lower():
        return "deleted"
    if attachment:
        return str(attachment.get("kind") or "unknown")
    if raw_type == 5:
        return "location"
    if raw_type in {7, 28}:
        return "system"
    if isinstance(data, str) and data:
        return "text"
    return "unknown"


def _text_for(record: Mapping[str, Any], kind: str, attachment: Mapping[str, Any] | None) -> str | None:
    data = record.get("data")
    caption = record.get("caption")
    if kind == "deleted" or (attachment and data == MISSING_MEDIA):
        return None
    if kind == "contact" and isinstance(data, str):
        return strip_html(data)
    if attachment and attachment.get("path"):
        return str(caption) if caption else None
    if isinstance(data, str) and data:
        if re.search(r"</?(?:br|b|i|strong|em|s|strike|u)\b", data, re.IGNORECASE):
            return strip_html(data)
        return data
    return str(caption) if caption else None


def _normalize_message(
    source_id: str,
    jid: str,
    map_key: str,
    raw: Mapping[str, Any],
    entry_index: int,
    contacts: Mapping[str, Any] | None,
    content_root: Path | None,
    source_path: str | Path | None,
) -> dict[str, Any]:
    raw_type_value = raw.get("message_type")
    try:
        raw_type = int(raw_type_value) if raw_type_value is not None else None
    except (TypeError, ValueError):
        raw_type = None
    sender = raw.get("sender")
    from_me = bool(raw.get("from_me"))
    attachment = _attachment(raw, raw_type, content_root, source_path)
    kind = _kind(raw_type, raw, attachment)
    reply_id = raw.get("reply")
    quote_text = raw.get("quoted_data")
    return {
        "id": f"{source_id}|{jid}|{map_key}",
        "map_key": str(map_key),
        "key_id": str(raw.get("key_id") or ""),
        "entry_index": entry_index,
        "timestamp": _timestamp(raw.get("timestamp")),
        "time": raw.get("time"),
        "direction": "outgoing" if from_me else "incoming",
        "from_me": from_me,
        "sender": str(sender) if sender is not None else None,
        "sender_name": "You" if from_me else contact_name(contacts, sender),
        "kind": kind,
        "text": _text_for(raw, kind, attachment),
        "caption": raw.get("caption"),
        "attachment": attachment,
        "quote": {
            "reply_id": str(reply_id) if reply_id else None,
            "quoted_text": str(quote_text) if quote_text else None,
            "target_id": None,
        }
        if reply_id or quote_text
        else None,
        "reactions": _reactions(raw, contacts),
        "raw_type": raw_type,
        "raw_data": raw.get("data"),
        "raw_meta": bool(raw.get("meta")),
        "raw_mime": raw.get("mime"),
    }


def iter_normalized_messages(
    payload: Mapping[str, Any],
    source_id: str,
    jid: str | None = None,
    contacts: Mapping[str, Any] | None = None,
    content_root: str | Path | None = None,
    source_path: str | Path | None = None,
):
    """Yield normalized messages without retaining a whole chat in memory."""

    resolved_jid, chat = _outer_chat(payload, jid)
    root = Path(content_root) if content_root else None
    for index, (map_key, raw) in enumerate(_as_mapping(chat.get("messages")).items()):
        if isinstance(raw, Mapping):
            yield _normalize_message(
                source_id,
                resolved_jid,
                str(map_key),
                raw,
                index,
                contacts,
                root,
                source_path,
            )


def normalize_chat_payload(
    payload: Mapping[str, Any],
    source_id: str,
    jid: str | None = None,
    contacts: Mapping[str, Any] | None = None,
    content_root: str | Path | None = None,
    source_path: str | Path | None = None,
) -> dict[str, Any]:
    """Return a normalized, chronologically ordered chat response."""

    resolved_jid, chat = _outer_chat(payload, jid)
    messages = list(iter_normalized_messages(payload, source_id, jid, contacts, content_root, source_path))
    messages.sort(key=lambda message: (message["timestamp"] is None, message["timestamp"] or 0, message["entry_index"]))
    by_key_id: dict[str, dict[str, Any]] = {}
    for message in messages:
        key_id = message["key_id"]
        if key_id:
            by_key_id.setdefault(key_id, message)
    for message in messages:
        quote = message.get("quote")
        if quote and quote.get("reply_id") in by_key_id:
            quote["target_id"] = by_key_id[quote["reply_id"]]["id"]
    return {
        "jid": resolved_jid,
        "name": chat.get("name"),
        "kind": "group" if resolved_jid.endswith("@g.us") else "direct",
        "message_count": len(messages),
        "messages": messages,
    }


def _call_status(text: str) -> str:
    lowered = text.lower()
    if "missed" in lowered:
        return "missed"
    if "not answered" in lowered or "no answer" in lowered:
        return "not_answered"
    if "cancel" in lowered:
        return "cancelled"
    if "complete" in lowered or "answered" in lowered:
        return "completed"
    return "other"


def normalize_calls_payload(
    payload: Mapping[str, Any],
    source_id: str,
    contacts: Mapping[str, Any] | None = None,
) -> list[dict[str, Any]]:
    """Normalize the exporter’s separate global calls file."""

    _, root = _outer_chat(payload)
    raw_calls = _as_mapping(root.get("messages"))
    calls = []
    for index, (map_key, raw) in enumerate(raw_calls.items()):
        if not isinstance(raw, Mapping):
            continue
        text = str(raw.get("data") or "")
        participant = str(raw.get("sender") or "")
        calls.append(
            {
                "id": f"{source_id}|call|{map_key}",
                "key_id": str(raw.get("key_id") or ""),
                "entry_index": index,
                "timestamp": _timestamp(raw.get("timestamp")),
                "time": raw.get("time"),
                "direction": "outgoing" if raw.get("from_me") else "incoming",
                "from_me": bool(raw.get("from_me")),
                "participant": participant,
                "participant_name": contact_name(contacts, participant),
                "kind": "video" if "video" in text.lower() else "voice",
                "status": _call_status(text),
                "raw_text": text,
            }
        )
    calls.sort(key=lambda call: (call["timestamp"] is None, call["timestamp"] or 0, call["entry_index"]))
    return calls


def load_json(path: str | Path) -> Mapping[str, Any]:
    with Path(path).open("r", encoding="utf-8") as handle:
        value = json.load(handle)
    return value if isinstance(value, Mapping) else {}
