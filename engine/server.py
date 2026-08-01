"""Small standard-library server for the archive and normalized chat API."""

from __future__ import annotations

import argparse
import json
import mimetypes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

if __package__ in {None, ""}:  # Allow `python3 engine/server.py` from the project root.
    import sys

    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from engine.config import CONTENT_ROOT, INDEX_PATH, SEARCH_INDEX_PATH, WEB_ROOT
from engine.normalize import load_json, normalize_calls_payload, normalize_chat_payload
from engine.search import SEARCH_INDEX_NAME, SearchUnavailable, search_messages


def _safe_child(root: Path, relative: str) -> Path | None:
    base = root.resolve()
    candidate = (base / relative.lstrip("/")).resolve()
    try:
        candidate.relative_to(base)
    except ValueError:
        return None
    return candidate


class ArchiveRequestHandler(BaseHTTPRequestHandler):
    """Serve only the project web root, archive content, and read-only APIs."""

    web_root = WEB_ROOT
    content_root = CONTENT_ROOT
    index_path = INDEX_PATH
    search_path = SEARCH_INDEX_PATH
    server_version = "WhatsAppArchive/1.0"

    def _json(self, value: object, status: int = 200) -> None:
        body = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _load_index(self) -> dict:
        try:
            value = load_json(self.index_path)
        except (OSError, json.JSONDecodeError):
            return {}
        return dict(value)

    def _source(self, index: dict, source_id: str) -> dict | None:
        for source in index.get("sources", []):
            if source.get("id") == source_id:
                return source
        return None

    def _api(self, path: str) -> bool:
        query = parse_qs(urlsplit(self.path).query)
        if path == "/api/index":
            self._json(self._load_index())
            return True
        if path not in {"/api/chat", "/api/calls", "/api/search"}:
            return False

        index = self._load_index()
        source_id = query.get("source", [""])[0]
        source = self._source(index, source_id)
        if not source:
            self._json({"error": "source not found"}, 404)
            return True
        if path == "/api/search":
            search_query = query.get("q", [""])[0].strip()
            try:
                limit = int(query.get("limit", ["100"])[0])
                offset = int(query.get("offset", ["0"])[0])
            except ValueError:
                self._json({"error": "invalid pagination"}, 400)
                return True
            if not 3 <= len(search_query) <= 200:
                self._json({"error": "query must be between 3 and 200 characters"}, 400)
                return True
            if not 1 <= limit <= 200 or offset < 0:
                self._json({"error": "invalid pagination"}, 400)
                return True
            try:
                results = search_messages(self.search_path, source_id, search_query, limit, offset)
            except SearchUnavailable as error:
                self._json({"error": str(error)}, 503)
                return True
            self._json(results)
            return True
        if path == "/api/calls":
            calls = source.get("calls")
            if not calls:
                self._json({"calls": []})
                return True
            relative = calls.get("file", "")
            file_path = _safe_child(self.content_root, relative)
            if not file_path or not file_path.is_file():
                self._json({"error": "calls file not found"}, 404)
                return True
            try:
                payload = load_json(file_path)
            except (OSError, json.JSONDecodeError):
                self._json({"error": "invalid calls file"}, 500)
                return True
            self._json({"calls": normalize_calls_payload(payload, source_id, source.get("contacts", {}))})
            return True

        jid = query.get("jid", [""])[0]
        chat = next((item for item in source.get("chats", []) if item.get("jid") == jid), None)
        if not chat:
            self._json({"error": "chat not found"}, 404)
            return True
        file_path = _safe_child(self.content_root, chat.get("file", ""))
        if not file_path or not file_path.is_file():
            self._json({"error": "chat file not found"}, 404)
            return True
        try:
            payload = load_json(file_path)
        except (OSError, json.JSONDecodeError):
            self._json({"error": "invalid chat file"}, 500)
            return True
        normalized = normalize_chat_payload(
            payload,
            source_id,
            jid,
            source.get("contacts", {}),
            self.content_root,
            source.get("path", "."),
        )
        self._json({"chat": chat, "messages": normalized["messages"], "kind": normalized["kind"], "name": normalized["name"]})
        return True

    def _file_for(self, path: str) -> Path | None:
        if path == "/":
            return self.web_root / "index.html"
        if path == "/web" or path.startswith("/web/"):
            return _safe_child(self.web_root, path[len("/web/") :] if path.startswith("/web/") else "")
        if path == "/content" or path.startswith("/content/"):
            relative = path[len("/content/") :] if path.startswith("/content/") else ""
            if Path(relative).name.startswith(SEARCH_INDEX_NAME):
                return None
            return _safe_child(self.content_root, relative)
        return None

    def _serve_file(self, file_path: Path) -> None:
        if not file_path.is_file():
            self.send_error(404, "Not found")
            return
        size = file_path.stat().st_size
        start, end = 0, size - 1
        range_header = self.headers.get("Range")
        partial_response = False
        if range_header:
            if not range_header.startswith("bytes=") or "," in range_header:
                self.send_error(416, "Unsupported range")
                return
            spec = range_header[6:].strip()
            try:
                left, right = spec.split("-", 1)
                if left:
                    start = int(left)
                    end = int(right) if right else size - 1
                else:
                    length = int(right)
                    start = max(size - length, 0)
                    end = size - 1
                if start < 0 or start >= size or end < start:
                    raise ValueError
                end = min(end, size - 1)
            except ValueError:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.end_headers()
                return
            partial_response = True

        length = end - start + 1
        content_type = mimetypes.guess_type(file_path.name)[0] or "application/octet-stream"
        self.send_response(206 if partial_response else 200)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(length))
        self.send_header("Accept-Ranges", "bytes")
        if partial_response:
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        if self.command == "HEAD":
            return
        with file_path.open("rb") as handle:
            handle.seek(start)
            remaining = length
            while remaining:
                chunk = handle.read(min(64 * 1024, remaining))
                if not chunk:
                    break
                self.wfile.write(chunk)
                remaining -= len(chunk)

    def do_GET(self) -> None:  # noqa: N802 - stdlib handler API
        path = unquote(urlsplit(self.path).path)
        if path.startswith("/api/"):
            if self._api(path):
                return
            self.send_error(404, "Not found")
            return
        file_path = self._file_for(path)
        if file_path is None:
            self.send_error(404, "Not found")
            return
        self._serve_file(file_path)

    def do_HEAD(self) -> None:  # noqa: N802 - stdlib handler API
        self.do_GET()

    def log_message(self, format: str, *args: object) -> None:
        # Keep the command-line server quiet except for errors.
        if args and str(args[1]).startswith("4"):
            super().log_message(format, *args)


def make_server(
    host: str = "127.0.0.1",
    port: int = 8765,
    web_root: str | Path = WEB_ROOT,
    content_root: str | Path = CONTENT_ROOT,
) -> ThreadingHTTPServer:
    handler = type(
        "ConfiguredArchiveRequestHandler",
        (ArchiveRequestHandler,),
        {
            "web_root": Path(web_root).resolve(),
            "content_root": Path(content_root).resolve(),
            "index_path": Path(content_root).resolve() / "archive_index.json",
            "search_path": Path(content_root).resolve() / SEARCH_INDEX_NAME,
        },
    )
    return ThreadingHTTPServer((host, port), handler)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    server = make_server(args.host, args.port)
    print(f"Serving WhatsApp archive at http://{args.host}:{args.port}/")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
