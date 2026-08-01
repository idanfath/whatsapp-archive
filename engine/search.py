"""Build and query the generated archive message search index."""

from __future__ import annotations

import json
import os
import sqlite3
from pathlib import Path
from typing import Any, Iterable, Mapping


SEARCH_INDEX_NAME = "archive_search.sqlite3"
SEARCH_SCHEMA_VERSION = "1"


class SearchUnavailable(RuntimeError):
    """Raised when the generated search index cannot be queried."""


def _string(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, str):
        return value
    if isinstance(value, (dict, list)):
        return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    return str(value)


def _search_row(
    source_id: str,
    jid: str,
    chat_name: str,
    chat_kind: str,
    message: Mapping[str, Any],
) -> tuple[Any, ...]:
    text = _string(message.get("text"))
    caption = _string(message.get("caption"))
    sender = _string(message.get("sender"))
    sender_name = _string(message.get("sender_name"))
    raw_data = _string(message.get("raw_data"))
    display_text = text or caption or raw_data
    search_text = "\n".join(value for value in (text, caption, sender, sender_name, raw_data) if value)
    return (
        source_id,
        jid,
        chat_name,
        chat_kind,
        str(message.get("id") or ""),
        message.get("timestamp"),
        _string(message.get("time")),
        sender,
        sender_name,
        display_text,
        search_text,
    )


class SearchIndexBuilder:
    """Write a replacement search index without exposing a partial database."""

    def __init__(self, output_path: str | Path):
        self.output_path = Path(output_path).resolve()
        self.temporary_path = self.output_path.with_name(f"{self.output_path.name}.tmp")
        self.output_path.parent.mkdir(parents=True, exist_ok=True)
        self.temporary_path.unlink(missing_ok=True)
        self.connection = sqlite3.connect(self.temporary_path)
        os.chmod(self.temporary_path, 0o600)
        self.connection.executescript(
            """
            PRAGMA journal_mode=OFF;
            PRAGMA synchronous=OFF;
            CREATE TABLE search_metadata (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE messages (
                id INTEGER PRIMARY KEY,
                source_id TEXT NOT NULL,
                jid TEXT NOT NULL,
                chat_name TEXT NOT NULL,
                chat_kind TEXT NOT NULL,
                message_id TEXT NOT NULL UNIQUE,
                timestamp REAL,
                time TEXT NOT NULL,
                sender TEXT NOT NULL,
                sender_name TEXT NOT NULL,
                display_text TEXT NOT NULL,
                search_text TEXT NOT NULL
            );
            CREATE INDEX messages_source_time
                ON messages(source_id, timestamp DESC, message_id);
            CREATE VIRTUAL TABLE message_search USING fts5(
                search_text,
                content='messages',
                content_rowid='id',
                tokenize='trigram'
            );
            """
        )

    def add_messages(
        self,
        source_id: str,
        jid: str,
        chat_name: str,
        chat_kind: str,
        messages: Iterable[Mapping[str, Any]],
    ) -> None:
        rows = (_search_row(source_id, jid, chat_name, chat_kind, message) for message in messages)
        self.connection.executemany(
            """
            INSERT INTO messages (
                source_id, jid, chat_name, chat_kind, message_id, timestamp,
                time, sender, sender_name, display_text, search_text
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            rows,
        )
        self.connection.commit()

    def finish(self) -> None:
        self.connection.execute(
            "INSERT INTO search_metadata(key, value) VALUES ('schema_version', ?)",
            (SEARCH_SCHEMA_VERSION,),
        )
        self.connection.execute("INSERT INTO message_search(message_search) VALUES ('rebuild')")
        self.connection.commit()
        self.connection.close()
        os.chmod(self.temporary_path, 0o600)
        self.temporary_path.replace(self.output_path)

    def abort(self) -> None:
        self.connection.close()
        self.temporary_path.unlink(missing_ok=True)

    def __enter__(self) -> SearchIndexBuilder:
        return self

    def __exit__(self, exc_type: object, exc: object, traceback: object) -> bool:
        if exc_type is None:
            try:
                self.finish()
            except Exception:
                self.connection.close()
                self.temporary_path.unlink(missing_ok=True)
                raise
        else:
            self.abort()
        return False


def _fts_phrase(query: str) -> str:
    return f'"{query.replace(chr(34), chr(34) * 2)}"'


def _preview(text: str, query: str, length: int = 180) -> str:
    compact = " ".join(text.split())
    if len(compact) <= length:
        return compact
    match = compact.casefold().find(query.casefold())
    if match < 0:
        return f"{compact[: length - 1]}…"
    start = max(0, match - length // 3)
    end = min(len(compact), start + length)
    start = max(0, end - length)
    return f"{'…' if start else ''}{compact[start:end]}{'…' if end < len(compact) else ''}"


def search_messages(
    search_path: str | Path,
    source_id: str,
    query: str,
    limit: int = 100,
    offset: int = 0,
) -> dict[str, Any]:
    path = Path(search_path).resolve()
    if not path.is_file():
        raise SearchUnavailable("search index unavailable; run the indexer")
    try:
        connection = sqlite3.connect(f"{path.as_uri()}?mode=ro", uri=True)
        connection.row_factory = sqlite3.Row
        version = connection.execute(
            "SELECT value FROM search_metadata WHERE key = 'schema_version'"
        ).fetchone()
        if not version or version[0] != SEARCH_SCHEMA_VERSION:
            raise SearchUnavailable("search index is incompatible; run the indexer")
        rows = connection.execute(
            """
            SELECT m.jid, m.chat_name, m.chat_kind, m.message_id, m.timestamp,
                   m.time, m.sender, m.sender_name, m.display_text
            FROM message_search
            JOIN messages AS m ON m.id = message_search.rowid
            WHERE message_search MATCH ? AND m.source_id = ?
            ORDER BY m.timestamp IS NULL, m.timestamp DESC, m.message_id
            LIMIT ? OFFSET ?
            """,
            (_fts_phrase(query), source_id, limit + 1, offset),
        ).fetchall()
    except (sqlite3.Error, OSError) as error:
        raise SearchUnavailable("search index unavailable; run the indexer") from error
    finally:
        if "connection" in locals():
            connection.close()

    has_more = len(rows) > limit
    results = []
    for row in rows[:limit]:
        item = dict(row)
        item["preview"] = _preview(item.pop("display_text"), query)
        results.append(item)
    return {"results": results, "next_offset": offset + limit if has_more else None}
