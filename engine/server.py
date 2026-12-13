"""Serve the archive to this computer's browser. Standard library only."""

from __future__ import annotations

import argparse
import json
import mimetypes
import re
import sqlite3
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, parse_qsl, quote, unquote, urlsplit

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from engine.config import ARCHIVE_NAME, CONTENT_ROOT, SCHEMA_VERSION, WEB_ROOT, find_profiles

PAGE, MAX_PAGE = 80, 200

# Anything else downloads instead of opening, so a received .html or .svg cannot run here.
INLINE = re.compile(r"^(image/(jpeg|png|webp|gif|heic)|video/[\w.-]+|audio/[\w.-]+|application/pdf)$")

HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "same-origin",
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
}


class ApiError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


class Archive:
    """Read-only queries over archive.sqlite3."""

    def __init__(self, path: Path):
        if not path.is_file():
            raise ApiError(503, "No archive yet. Run: uv run engine/importer.py")
        self.db = sqlite3.connect(f"{path.as_uri()}?mode=ro", uri=True)
        self.db.row_factory = sqlite3.Row
        self.meta = dict(self.db.execute("SELECT key, value FROM meta").fetchall())
        if self.meta.get("schema") != SCHEMA_VERSION:
            self.close()
            raise ApiError(503, "The archive is from another version. Run: uv run engine/importer.py")

    def close(self) -> None:
        self.db.close()

    def rows(self, sql: str, *args) -> list[sqlite3.Row]:
        return self.db.execute(sql, args).fetchall()

    def chat(self, chat: int) -> sqlite3.Row:
        row = self.db.execute("SELECT * FROM chats WHERE id = ?", (chat,)).fetchone()
        if not row:
            raise ApiError(404, "Chat not found")
        return row

    @staticmethod
    def message(row: sqlite3.Row) -> dict:
        return {"id": row["id"], "chat": row["chat"], **json.loads(row["data"])}

    def bootstrap(self) -> dict:
        chats = []
        for row in self.rows("""SELECT c.*, c.avatar IS NOT NULL AS photo, m.data AS last FROM chats c
                                JOIN messages m ON m.id = c.preview ORDER BY c.last_ts DESC"""):
            chat = {k: row[k] for k in ("id", "jid", "kind", "name", "person", "archived", "locked", "favorite", "count", "photo", "last_ts")}
            chats.append(chat | {"first": row["first_id"], "final": row["last_id"], "last": json.loads(row["last"])})
        people = {row["id"]: [row["name"], row["phone"], row["saved"]] for row in self.rows("SELECT * FROM people")}
        return {"me": int(self.meta["me"] or 0), "version": self.meta["built"], "backups": json.loads(self.meta["backups"]), "people": people, "chats": chats}

    def messages(self, chat: int, before: int | None, after: int | None, around: int | None, limit: int) -> dict:
        info = self.chat(chat)
        first, last = info["first_id"], info["last_id"]
        if around is not None:
            start = max(first, min(around, last) - limit // 2)
        elif after is not None:
            start = max(first, after + 1)
        else:
            start = max(first, min(before if before is not None else last + 1, last + 1) - limit)
        end = min(last, start + limit - 1)
        if before is not None:
            end = min(end, before - 1)
        rows = self.rows("SELECT * FROM messages WHERE id BETWEEN ? AND ? ORDER BY id", start, end)
        return {"messages": [self.message(r) for r in rows], "older": start > first, "newer": end < last}

    def search(self, query: str, chat: int | None, limit: int, offset: int) -> dict:
        query = query.strip()
        if not query or len(query) > 200:
            raise ApiError(400, "Search needs 1 to 200 characters")
        args: list = []
        if len(query) >= 3:
            source = "search JOIN messages m ON m.id = search.rowid"
            where = ["search MATCH ?"]
            args.append('"' + query.replace('"', '""') + '"')
        else:
            # The index works on three letters, so shorter queries scan message text.
            source = "messages m"
            where = ["json_extract(m.data, '$.text') LIKE ? ESCAPE '\\'", "json_extract(m.data, '$.kind') != 'system'"]
            args.append("%" + re.sub(r"([\\%_])", r"\\\1", query) + "%")
        if chat is not None:
            info = self.chat(chat)
            where.append("m.id BETWEEN ? AND ?")
            args += [info["first_id"], info["last_id"]]
        else:
            # Locked chats are searchable only from inside, like in WhatsApp.
            where.append("m.chat NOT IN (SELECT id FROM chats WHERE locked)")
        rows = self.rows(f"SELECT m.* FROM {source} WHERE {' AND '.join(where)} ORDER BY m.ts DESC, m.id DESC LIMIT ? OFFSET ?",
                         *args, limit + 1, offset)
        return self._page(rows, limit, offset)

    def _page(self, rows: list[sqlite3.Row], limit: int, offset: int) -> dict:
        return {"messages": [self.message(r) for r in rows[:limit]], "next": offset + limit if len(rows) > limit else None}

    def starred(self, chat: int | None, limit: int, offset: int) -> dict:
        rows = self.rows("""SELECT * FROM messages WHERE starred AND (?1 IS NULL AND chat NOT IN (SELECT id FROM chats WHERE locked) OR chat = ?1)
                            ORDER BY ts DESC LIMIT ?2 OFFSET ?3""", chat, limit + 1, offset)
        return self._page(rows, limit, offset)

    def media(self, chat: int, tab: str, limit: int, offset: int) -> dict:
        self.chat(chat)
        if tab == "links":
            return self._page(self.rows("SELECT * FROM messages WHERE chat = ? AND link IS NOT NULL ORDER BY id DESC LIMIT ? OFFSET ?",
                                        chat, limit + 1, offset), limit, offset)
        kinds = {"media": "'image', 'video', 'gif', 'note'", "docs": "'document'"}.get(tab)
        if not kinds:
            raise ApiError(400, "Unknown tab")
        rows = self.rows(f"""SELECT d.info, d.message, m.ts, json_extract(m.data, '$.p') AS p, json_extract(m.data, '$.me') AS me
                             FROM media d JOIN messages m ON m.id = d.message
                             WHERE d.chat = ? AND d.kind IN ({kinds}) AND (d.path IS NOT NULL OR json_extract(d.info, '$.thumb'))
                             ORDER BY d.message DESC, d.id DESC LIMIT ? OFFSET ?""", chat, limit + 1, offset)
        items = [{**json.loads(r["info"]), "message": r["message"], "t": r["ts"], "p": r["p"], "me": bool(r["me"])} for r in rows[:limit]]
        return {"items": items, "next": offset + limit if len(rows) > limit else None}

    def info(self, chat: int) -> dict:
        row = self.chat(chat)
        members = [[r["person"], r["rank"]] for r in self.rows("SELECT person, rank FROM members WHERE chat = ? ORDER BY rank DESC", chat)]
        counts = self.rows("""SELECT sum(kind IN ('image', 'video', 'gif', 'note')) AS media, sum(kind = 'document') AS docs
                              FROM media WHERE chat = ? AND (path IS NOT NULL OR json_extract(info, '$.thumb'))""", chat)[0]
        links = self.rows("SELECT count(*) FROM messages WHERE chat = ? AND link IS NOT NULL", chat)[0][0]
        common = []
        if row["person"]:
            common = [r[0] for r in self.rows("SELECT chat FROM members WHERE person = ?", row["person"])]
        first = self.rows("SELECT ts FROM messages WHERE id = ?", row["first_id"])[0][0]
        return {"description": row["description"], "created": row["created"], "first": first, "members": members, "common": common,
                "media": counts["media"] or 0, "docs": counts["docs"] or 0, "links": links}

    def day(self, chat: int, timestamp: float) -> dict:
        info = self.chat(chat)
        row = self.db.execute("SELECT id FROM messages WHERE id BETWEEN ? AND ? AND ts >= ? ORDER BY id LIMIT 1",
                              (info["first_id"], info["last_id"], timestamp)).fetchone()
        return {"id": row["id"] if row else info["last_id"]}

    def calls(self, limit: int, offset: int) -> dict:
        rows = self.rows("SELECT id, data FROM calls ORDER BY ts DESC LIMIT ? OFFSET ?", limit + 1, offset)
        return {"calls": [{"id": r["id"], **json.loads(r["data"])} for r in rows[:limit]], "next": offset + limit if len(rows) > limit else None}


def _integer(query: dict, name: str, default: int | None = None, low: int = 0, high: int = 2**53) -> int | None:
    if name not in query:
        return default
    try:
        value = int(query[name])
    except ValueError:
        raise ApiError(400, f"{name} must be a number") from None
    if not low <= value <= high:
        raise ApiError(400, f"{name} is out of range")
    return value


def _required(query: dict, name: str) -> int:
    value = _integer(query, name)
    if value is None:
        raise ApiError(400, f"{name} is missing")
    return value


class Handler(BaseHTTPRequestHandler):
    server_version = "WhatsAppArchive/2"
    protocol_version = "HTTP/1.1"
    timeout = 60
    web_root = WEB_ROOT
    content_root = CONTENT_ROOT
    hosts = frozenset({"127.0.0.1", "localhost", "[::1]"})

    def do_GET(self) -> None:  # noqa: N802
        try:
            self._route()
        except ApiError as error:
            self._json({"error": str(error)}, error.status)
        except (BrokenPipeError, ConnectionResetError):
            self.close_connection = True

    do_HEAD = do_GET

    def _route(self) -> None:
        # A web page can point its own domain at 127.0.0.1; checking Host stops it reading the archive.
        if re.sub(r":\d+$", "", self.headers.get("Host", "")).lower() not in self.hosts:
            raise ApiError(403, "Open the archive through http://localhost")
        if self.headers.get("Sec-Fetch-Site") == "cross-site" and self.headers.get("Sec-Fetch-Mode") != "navigate":
            raise ApiError(403, "Cross-site requests are not allowed")
        url = urlsplit(self.path)
        path = unquote(url.path)
        if path == "/":
            return self._file(self.web_root / "index.html")
        if path.startswith("/assets/"):
            asset = (self.web_root / path[1:]).resolve()
            if not asset.is_relative_to((self.web_root / "assets").resolve()):
                raise ApiError(404, "Not found")
            return self._file(asset)
        if path == "/api/profiles":
            return self._json({"profiles": [self._profile(p) for p in find_profiles(self.content_root)]})
        scoped = re.fullmatch(r"/p/([^/]+)/(.+)", path)
        profile = next((p for p in find_profiles(self.content_root) if scoped and p.name == scoped[1]), None)
        if not profile:
            raise ApiError(404, "Not found")
        rest = scoped[2]
        archive = Archive(profile / ARCHIVE_NAME)
        try:
            if rest.startswith("api/"):
                return self._json(self._api(archive, rest[4:], dict(parse_qsl(url.query, keep_blank_values=True))))
            match = re.fullmatch(r"(media|thumb|quote|avatar)/(\d{1,15})", rest)
            if not match:
                raise ApiError(404, "Not found")
            return self._blob(profile, archive, match[1], int(match[2]), "download" in parse_qs(url.query, keep_blank_values=True))
        finally:
            archive.close()

    @staticmethod
    def _profile(path: Path) -> dict:
        try:
            archive = Archive(path / ARCHIVE_NAME)
        except ApiError as error:
            return {"name": path.name, "ready": False, "problem": str(error)}
        try:
            return {"name": path.name, "ready": True, "phone": archive.meta["phone"]}
        finally:
            archive.close()

    def _api(self, archive: Archive, name: str, query: dict) -> dict:
        limit = _integer(query, "limit", PAGE, 1, MAX_PAGE)
        offset = _integer(query, "offset", 0)
        if name == "bootstrap":
            return archive.bootstrap()
        if name == "messages":
            return archive.messages(_required(query, "chat"), _integer(query, "before"), _integer(query, "after"), _integer(query, "around"), limit)
        if name == "search":
            return archive.search(query.get("q", ""), _integer(query, "chat"), limit, offset)
        if name == "starred":
            return archive.starred(_integer(query, "chat"), limit, offset)
        if name == "media":
            return archive.media(_required(query, "chat"), query.get("tab", "media"), limit, offset)
        if name == "info":
            return archive.info(_required(query, "chat"))
        if name == "day":
            return archive.day(_required(query, "chat"), _required(query, "ts"))
        if name == "calls":
            return archive.calls(limit, offset)
        raise ApiError(404, "Not found")

    def _blob(self, profile: Path, archive: Archive, kind: str, number: int, download: bool) -> None:
        if kind == "media":
            row = archive.db.execute("SELECT path, mime, name FROM media WHERE id = ?", (number,)).fetchone()
            if not row or not row["path"]:
                raise ApiError(404, "This file is not in the backup")
            path = (profile / row["path"]).resolve()
            if not any(path.is_relative_to((profile / root).resolve()) for root in json.loads(archive.meta["media_roots"])):
                raise ApiError(404, "Not found")
            return self._file(path, (row["mime"] or "").split(";")[0].strip(), row["name"] or path.name, download)
        if kind == "avatar":
            row = archive.db.execute("SELECT avatar AS image FROM chats WHERE id = ?", (number,)).fetchone()
        else:
            row = archive.db.execute("SELECT image FROM thumbs WHERE id = ?", (f"{kind[0] if kind == 'quote' else 'm'}{number}",)).fetchone()
        if not row or not row["image"]:
            raise ApiError(404, "Not found")
        image = bytes(row["image"])
        mime = "image/png" if image.startswith(b"\x89PNG") else "image/webp" if image[8:12] == b"WEBP" else "image/jpeg"
        self._start(200, mime, len(image), {"Cache-Control": "private, max-age=86400"})
        self._body(image)

    def _start(self, status: int, mime: str, length: int, extra: dict[str, str] | None = None) -> None:
        self.send_response(status)
        for name, value in {**HEADERS, "Content-Type": mime, "Content-Length": str(length), **(extra or {})}.items():
            self.send_header(name, value)
        self.end_headers()

    def _body(self, data: bytes) -> None:
        if self.command != "HEAD":
            self.wfile.write(data)

    def _json(self, value: object, status: int = 200) -> None:
        data = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode()
        self._start(status, "application/json; charset=utf-8", len(data), {"Cache-Control": "no-store"})
        self._body(data)

    def _file(self, path: Path, mime: str | None = None, name: str | None = None, download: bool = False) -> None:
        if not path.is_file():
            raise ApiError(404, "Not found")
        extra = {"Accept-Ranges": "bytes", "Cache-Control": "private, max-age=86400" if name else "no-cache"}
        mime = mime or mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        if name:
            inline = INLINE.match(mime) and not download
            mime = mime if INLINE.match(mime) else "application/octet-stream"
            extra["Content-Disposition"] = f"{'inline' if inline else 'attachment'}; filename*=UTF-8''{quote(name, safe='')}"
        elif mime.startswith("text/"):
            mime += "; charset=utf-8"
        size = path.stat().st_size
        start, end, status = 0, size - 1, 200
        requested = re.fullmatch(r"bytes=(\d*)-(\d*)", self.headers.get("Range", "").strip())
        if requested and (requested[1] or requested[2]):
            if requested[1]:
                start = int(requested[1])
                end = min(int(requested[2]), size - 1) if requested[2] else size - 1
            else:
                start = max(size - int(requested[2]), 0)
            if start > end:
                return self._start(416, mime, 0, {"Content-Range": f"bytes */{size}"})
            status = 206
            extra["Content-Range"] = f"bytes {start}-{end}/{size}"
        self._start(status, mime, end - start + 1, extra)
        if self.command == "HEAD":
            return
        with path.open("rb") as handle:
            handle.seek(start)
            remaining = end - start + 1
            while remaining and (chunk := handle.read(min(256 * 1024, remaining))):
                self.wfile.write(chunk)
                remaining -= len(chunk)

    def log_message(self, format: str, *args: object) -> None:
        if len(args) > 1 and str(args[1]).startswith("5"):
            super().log_message(format, *args)


def make_server(host: str = "127.0.0.1", port: int = 8765, web_root: Path = WEB_ROOT, content_root: Path = CONTENT_ROOT,
                allow_hosts: tuple[str, ...] = ()) -> ThreadingHTTPServer:
    handler = type("ArchiveHandler", (Handler,), {
        "web_root": Path(web_root).resolve(), "content_root": Path(content_root).resolve(),
        "hosts": Handler.hosts | {h.lower() for h in allow_hosts},
    })
    return ThreadingHTTPServer((host, port), handler)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--content-root", type=Path, default=CONTENT_ROOT)
    parser.add_argument("--allow-host", action="append", default=[], metavar="NAME", help="also accept this address in the browser")
    args = parser.parse_args()
    server = make_server(args.host, args.port, content_root=args.content_root, allow_hosts=(*args.allow_host,))
    if not any((p / ARCHIVE_NAME).is_file() for p in find_profiles(args.content_root)):
        print("No archive yet. Run: uv run engine/importer.py")
    print(f"Serving WhatsApp archive at http://{args.host}:{args.port}/")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
