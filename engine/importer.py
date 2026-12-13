# /// script
# requires-python = ">=3.11"
# dependencies = ["pycryptodome>=3.20"]
# ///
"""Build content/<profile>/archive.sqlite3 from WhatsApp Android backups.

Each profile is one account. All backups in content/<profile>/<backup>/WhatsApp
are combined: Databases/msgstore.db(.crypt15) is decrypted in memory using the
64-digit key in key.txt, and files in Media are used from whichever backup has
them. Backups are only read. Names come from content/<profile>/contacts/*.vcf.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import re
import sqlite3
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any, Iterable, Iterator

if __package__ in {None, ""}:
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from engine.backups import Backup, Merged, read_backup
from engine.config import ARCHIVE_NAME, CONTENT_ROOT, SCHEMA_VERSION, find_profiles
from engine.contacts import load_contacts, parse_vcards

SCHEMA = """
PRAGMA journal_mode=OFF;
PRAGMA synchronous=OFF;
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE people (id INTEGER PRIMARY KEY, phone TEXT, name TEXT, saved INTEGER NOT NULL);
CREATE TABLE chats (
    id INTEGER PRIMARY KEY, jid TEXT NOT NULL UNIQUE, kind TEXT NOT NULL, name TEXT, person INTEGER,
    archived INTEGER NOT NULL, locked INTEGER NOT NULL, favorite INTEGER NOT NULL,
    created REAL, description TEXT, avatar BLOB,
    first_id INTEGER NOT NULL, last_id INTEGER NOT NULL, count INTEGER NOT NULL, last_ts REAL,
    preview INTEGER NOT NULL -- newest real message, so joins and settings do not reorder the list
);
-- IDs are contiguous and chronological inside a chat, so a page is an ID range.
CREATE TABLE messages (
    id INTEGER PRIMARY KEY, chat INTEGER NOT NULL, ts REAL NOT NULL, starred INTEGER NOT NULL,
    link TEXT, data TEXT NOT NULL
);
CREATE TABLE media (
    id INTEGER PRIMARY KEY, chat INTEGER NOT NULL, message INTEGER NOT NULL, kind TEXT NOT NULL,
    path TEXT, mime TEXT, name TEXT, info TEXT NOT NULL
);
CREATE TABLE thumbs (id TEXT PRIMARY KEY, image BLOB NOT NULL) WITHOUT ROWID;
CREATE TABLE members (chat INTEGER NOT NULL, person INTEGER NOT NULL, rank INTEGER NOT NULL);
CREATE TABLE calls (id INTEGER PRIMARY KEY, ts REAL NOT NULL, data TEXT NOT NULL);
CREATE VIRTUAL TABLE search USING fts5(body, content='', tokenize='trigram');
"""

INDEXES = """
CREATE INDEX messages_starred ON messages(ts) WHERE starred;
CREATE INDEX messages_link ON messages(chat, id) WHERE link IS NOT NULL;
CREATE INDEX media_chat ON media(chat, message, id);
CREATE INDEX members_chat ON members(chat);
"""

KINDS = {
    0: "text", 1: "image", 2: "audio", 3: "video", 4: "contact", 5: "location", 9: "document",
    10: "call", 11: "waiting", 13: "gif", 14: "contact", 15: "deleted", 16: "location", 20: "sticker",
    23: "image", 25: "image", 27: "text", 42: "image", 43: "video", 64: "deleted", 66: "poll",
    81: "note", 82: "audio", 90: "call", 92: "event", 99: "album", 103: "status",
}
VIEW_ONCE = {42, 43, 82}
MEDIA_KINDS = {"image", "audio", "video", "gif", "note", "sticker", "document"}
STATUS = {0: "pending", 4: "sent", 5: "delivered", 8: "played", 13: "read"}

# message_association types: album members, then HD/motion copies of another message.
ALBUM_MEMBER = 2
DUPLICATE_OF = {7, 11, 12}

REACTION, POLL_VOTE, EDIT, PIN = 56, 67, 74, 79

GROUP_SETTINGS = {21, 29, 30, 31, 32, 91, 92}
WELL_KNOWN = {"0": "WhatsApp", "13135550002": "Meta AI"}

_URL = re.compile(r"https?://[^\s<>\"]+", re.IGNORECASE)
_MENTION = re.compile(r"@(\d{6,})")


class People:
    """Merge phone and privacy (LID) identities into one person each."""

    def __init__(self, backup: Merged, contacts: dict[str, str]):
        self.jids = {i: (user or "", server or "", raw) for i, user, server, raw in
                     backup.rows("jid", "_id", "user", "server", "raw_string")}
        self.phone_of = {}
        for lid, phone in backup.rows("jid_map", "lid_row_id", "jid_row_id"):
            if lid in self.jids and phone in self.jids:
                self.phone_of[self.jids[lid][0]] = self.jids[phone][0]
        self.contacts = contacts
        self.fallback = dict(WELL_KNOWN)
        # WhatsApp keeps a masked number ("+62∙∙∙∙12") for people whose phone it hides.
        self.masked = {self.jids[i][0]: label for i, label in backup.rows("lid_display_name", "lid_row_id", "display_name")
                       if i in self.jids and label}
        self.ids: dict[str, int] = {}
        self.known = {user for user, server, _ in self.jids.values() if server in {"s.whatsapp.net", "lid"}}

    def key(self, jid_row: int | None) -> str | None:
        user, server, _ = self.jids.get(jid_row, ("", "", None))
        if not user:
            return None
        if server in {"lid", "hosted.lid"}:
            return self.phone_of.get(user, f"lid:{user}")
        return user if server in {"s.whatsapp.net", "hosted"} else f"{server}:{user}"

    def number(self, key: str | None) -> int | None:
        return None if key is None else self.ids.setdefault(key, len(self.ids) + 1)

    def get(self, jid_row: int | None) -> int | None:
        return self.number(self.key(jid_row))

    def mentioned(self, digits: str) -> int | None:
        if digits not in self.known:
            return None
        return self.number(self.phone_of.get(digits, digits))

    def table(self) -> Iterator[tuple]:
        for key, number in self.ids.items():
            saved = self.contacts.get(key)
            phone = self.masked.get(key.removeprefix("lid:")) if ":" in key else key
            yield number, phone, saved or self.fallback.get(key), int(bool(saved))


def _system_text(action: int, sender: int | None, targets: list[int], text: str | None, blocked: bool | None) -> str | None:
    """Describe a group event; {n} stands for person n. None means it is not worth showing."""

    who = f"{{{sender}}}" if sender else None
    others = ", ".join(f"{{{t}}}" for t in targets)
    if action == 1:
        return f"{who or 'Someone'} changed the group name to “{text or ''}”"
    if action == 4 and who:
        return f"{who} was added"
    if action == 5 and who:
        return f"{who} left"
    if action == 6:
        return f"{who or 'Someone'} changed this group's icon"
    if action in {10, 28}:
        return "{old} changed their phone number to {new}"
    if action == 11:
        return f"{who or 'Someone'} created group “{text or ''}”"
    if action == 12 and others:
        return f"{who} added {others}" if who else f"{others} was added"
    if action == 13 and others:
        return f"{others} left"
    if action == 14 and others:
        return f"{who or 'Someone'} removed {others}"
    if action == 15 and others:
        return f"{others} is now an admin"
    if action in {20, 79} and others:
        return f"{others} joined" + (" using an invite link" if action == 20 else "")
    if action == 27:
        return f"{who or 'Someone'} changed the group description"
    if action in GROUP_SETTINGS and who:
        return f"{who} changed this group's settings"
    if action == 56:
        return f"{who or 'You'} updated the disappearing messages timer"
    if action == 58:
        return "You blocked this contact" if blocked else "You unblocked this contact"
    if action == 67:
        return "Messages and calls are end-to-end encrypted."
    if action == 118 and who:
        return f"{who} pinned a message"
    return None


def _compact(value: dict) -> dict:
    return {k: v for k, v in value.items() if v not in (None, "", [], {}, False)}


class Files:
    """Find received files across the Media folders of a profile's backups."""

    def __init__(self, profile: Path, sources: list[Path]):
        self.profile = profile
        self.roots = [(source, (source / "Media").resolve()) for source in sources]

    def find(self, size: int | None, *recorded: str | None) -> str | None:
        """Return the file's path below the profile folder. A copy of the recorded size wins over others."""

        fallback = None
        for value in recorded:
            relative = (value or "").replace("\\", "/")
            media_at = relative.find("Media/")
            if media_at < 0:
                continue
            for source, root in self.roots:
                path = source / relative[media_at:]
                if path.resolve().is_relative_to(root) and path.is_file():
                    found = os.path.relpath(path, self.profile)
                    if size is None or path.stat().st_size == size:
                        return found
                    fallback = fallback or found
        return fallback


def _group(rows: Iterable[tuple]) -> dict[Any, list]:
    grouped = defaultdict(list)
    for key, *rest in rows:
        grouped[key].append(rest[0] if len(rest) == 1 else tuple(rest))
    return grouped


def find_backups(profile: Path) -> list[tuple[Path, Path]]:
    """Return the (WhatsApp folder, message database) of each backup in a profile."""

    found = []
    for source in sorted(profile.glob("*/WhatsApp")):
        for name in ("msgstore.db", "msgstore.db.crypt15"):
            if (source / "Databases" / name).is_file():
                found.append((source, source / "Databases" / name))
                break
    if not found:
        raise SystemExit(f"No <backup>/WhatsApp/Databases/msgstore.db.crypt15 found in {profile}")
    return found


def build(profile: Path, log=lambda message: None) -> dict[str, int]:
    """Combine every backup in the profile into its archive."""

    profile = profile.resolve()
    backups = []
    sources = {}
    for source, database in find_backups(profile):
        name = source.parent.name
        log(f"Reading {profile.name}/{name}")
        backups.append(Backup(read_backup(database, source / "key.txt"), name))
        sources[name] = source
    backup = Merged(backups)
    contacts = load_contacts(profile / "contacts")
    # Newest first. A folder with only Media and no database still supplies files.
    ordered = [sources[b.name] for b in backup.backups]
    ordered += [source for source in sorted(profile.glob("*/WhatsApp")) if source not in ordered]

    output = profile / ARCHIVE_NAME
    temporary = output.with_name(output.name + ".tmp")
    temporary.unlink(missing_ok=True)
    os.close(os.open(temporary, os.O_CREAT | os.O_WRONLY, 0o600))
    target = sqlite3.connect(temporary)
    try:
        target.executescript(SCHEMA)
        people = People(backup, contacts)
        stats = _Import(backup, people, Files(profile, ordered), target, log).run()
        me = stats.pop("me")
        target.executemany("INSERT INTO meta VALUES (?, ?)", {
            "schema": SCHEMA_VERSION,
            "built": str(int(time.time())),
            "me": str(me or ""),
            "phone": next((key for key, number in people.ids.items() if number == me and ":" not in key), ""),
            "backups": json.dumps(backup.summary(), ensure_ascii=False),
            "media_roots": json.dumps([os.path.relpath(source / "Media", profile) for source in ordered], ensure_ascii=False),
        }.items())
        target.executescript(INDEXES)
        target.commit()
        target.close()
        temporary.replace(output)
    except BaseException:
        target.close()
        temporary.unlink(missing_ok=True)
        raise
    finally:
        backup.close()
    return stats


class _Import:
    def __init__(self, backup: Merged, people: People, files: Files, target: sqlite3.Connection, log):
        self.backup, self.people, self.files, self.target, self.log = backup, people, files, target, log
        rows = backup.rows
        media = ("message_media", "message_row_id", "file_path", "mime_type", "media_name", "file_length", "width", "height",
                 "media_duration", "file_hash", "media_caption", "page_count")
        self.media = {r[0]: r[1:] for r in rows(*media)}
        self.thumbs = {i: t for i, t in rows("message_thumbnail", "message_row_id", "thumbnail") if t}
        # The phone may have cleared a file or preview that another backup still has.
        self.other_paths = defaultdict(list)
        for source, *record in backup.spare(*media):
            self.media.setdefault(source, tuple(record))
            if record[0] and record[0] != self.media[source][0]:
                self.other_paths[source].append(record[0])
        for source, thumb in backup.spare("message_thumbnail", "message_row_id", "thumbnail"):
            if thumb:
                self.thumbs.setdefault(source, thumb)
        self.hash_thumbs = {h: t for h, t in rows("media_hash_thumbnail", "media_hash", "thumbnail") if t}
        self.waveforms = dict(rows("audio_data", "message_row_id", "waveform"))
        self.quotes = {r[0]: r[1:] for r in rows("message_quoted", "message_row_id", "key_id", "from_me",
                       "sender_jid_row_id", "message_type", "text_data")}
        self.quote_thumbs = {i: t for i, t in rows("message_quoted_text", "message_row_id", "thumbnail") if t}
        self.quote_names = {}
        for i, thumb, name in rows("message_quoted_media", "message_row_id", "thumbnail", "media_name"):
            self.quote_names[i] = name
            if thumb:
                self.quote_thumbs[i] = thumb
        self.links = {r[0]: r[1:] for r in rows("message_text", "message_row_id", "url", "page_title", "description")}
        self.locations = {r[0]: r[1:] for r in rows("message_location", "message_row_id", "latitude", "longitude", "place_name", "place_address")}
        self.vcards = _group(rows("message_vcard", "message_row_id", "vcard"))
        self.forwarded = dict(rows("message_forwarded", "message_row_id", "forward_score"))
        self.edited = {i for i, in rows("message_edit_info", "message_row_id")}
        self.actions = dict(rows("message_system", "message_row_id", "action_type"))
        self.targets = _group(rows("message_system_chat_participant", "message_row_id", "user_jid_row_id"))
        self.renumbered = {i: (a, b) for i, a, b in rows("message_system_number_change", "message_row_id", "old_jid_row_id", "new_jid_row_id")}
        self.blocked = dict(rows("message_system_block_contact", "message_row_id", "is_blocked"))
        self.revoked_by = dict(rows("message_revoked", "message_row_id", "admin_jid_row_id"))
        self.albums = {i: (a or 0) + (b or 0) for i, a, b in rows("message_album", "message_row_id", "image_count", "video_count")}
        self.templates = dict(rows("message_template", "message_row_id", "content_text_data"))
        self.events = {r[0]: r[1:] for r in rows("message_event", "message_row_id", "name", "description", "start_time", "location_name")}
        self.calls = {r[0]: r[1:] for r in rows("call_log", "_id", "jid_row_id", "from_me", "timestamp", "video_call", "duration", "call_result", "group_jid_row_id")}
        self.call_of = dict(rows("message_call_log", "message_row_id", "call_log_row_id"))
        self._load_add_ons()
        self._load_fallback_names()

    def _load_add_ons(self) -> None:
        rows = self.backup.rows
        reactions = dict(rows("message_add_on_reaction", "message_add_on_row_id", "reaction"))
        choices = _group(rows("message_add_on_poll_vote_selected_option", "message_add_on_row_id", "message_poll_option_id"))
        options = _group(rows("message_poll_option", "message_row_id", "_id", "option_name"))
        pin_state = dict(rows("message_add_on_pin_in_chat", "message_add_on_row_id", "pin_in_chat_state"))
        self.reactions: dict[int, dict] = defaultdict(dict)
        self.pinned: set[int] = set()
        votes: dict[int, dict] = defaultdict(dict)
        # Later entries from the same person replace earlier ones.
        ordered = sorted(rows("message_add_on", "timestamp", "_id", "parent_message_row_id", "message_add_on_type", "from_me", "sender_jid_row_id"),
                         key=lambda r: (r[0] or 0, r[1]))
        for _, add_on, parent, kind, from_me, sender in ordered:
            who = 0 if from_me else self.people.key(sender) or ""
            if kind == REACTION:
                self.reactions[parent][who] = reactions.get(add_on)
            elif kind == POLL_VOTE:
                votes[parent][who] = choices.get(add_on, [])
            elif kind == PIN:
                (self.pinned.add if pin_state.get(add_on) == 1 else self.pinned.discard)(parent)
        self.polls = {}
        for message, entries in options.items():
            tally = {option: [] for option, _ in entries}
            for who, chosen in votes.get(message, {}).items():
                for option in chosen:
                    if option in tally:
                        tally[option].append(who)
            self.polls[message] = [(name, tally[option]) for option, name in entries]

    def _load_fallback_names(self) -> None:
        """Use names from shared contact cards when a number is not saved."""

        for cards in self.vcards.values():
            for text in cards:
                for card in parse_vcards(text or ""):
                    for phone in card["phones"]:
                        self.people.fallback.setdefault(phone["id"], card["name"])

    def person(self, who: int | str) -> int | None:
        """0 is the archive owner; clients show a null person as "You"."""

        return None if who == 0 else self.people.number(who or None)

    def run(self) -> dict[str, int]:
        self._load_chats()
        groups = self._load_messages()
        self._assign_ids(groups)
        self.log("Writing messages")
        counts = self._write_chats(groups)
        self._write_calls()
        self.target.executemany("INSERT INTO people VALUES (?, ?, ?, ?)", self.people.table())
        counts["named people"] = self.target.execute("SELECT count(*) FROM people WHERE name IS NOT NULL").fetchone()[0]
        counts["me"] = self.me
        return counts

    def _load_chats(self) -> None:
        rows = self.backup.rows
        self.chats: dict[str, dict] = {}
        self.chat_key: dict[int, str] = {}
        channel_names = dict(rows("newsletter", "chat_row_id", "name"))
        favorites = {self.people.key(j) if self.people.jids.get(j, ("", ""))[1] != "g.us" else self.people.jids[j][2]
                     for j, in rows("favorite", "jid_row_id")}
        for row, jid, subject, created, archived, locked in rows(
            "chat", "_id", "jid_row_id", "subject", "created_timestamp", "archived", "chat_lock"):
            user, server, raw = self.people.jids.get(jid, ("", "", None))
            kind = {"g.us": "group", "s.whatsapp.net": "direct", "lid": "direct", "bot": "direct", "newsletter": "channel"}.get(server)
            if not kind:
                continue
            key = self.people.key(jid) if kind == "direct" else raw
            self.chat_key[row] = key
            chat = self.chats.setdefault(key, {"kind": kind, "name": None, "person": self.people.number(key) if kind == "direct" else None,
                                               "archived": 0, "locked": 0, "favorite": int(key in favorites), "created": None, "jids": []})
            chat["jids"].append(jid)
            if kind != "direct":
                chat["name"] = subject or channel_names.get(row)
            chat["archived"] |= int(bool(archived))
            chat["locked"] |= int(bool(locked))
            chat["created"] = chat["created"] or (created / 1000 if created and kind == "group" else None)

    def _load_messages(self) -> dict[str, list]:
        parents, self.members_of = {}, defaultdict(list)
        self.duplicates: dict[int, list] = defaultdict(list)
        for child, parent, kind in self.backup.rows("message_association", "child_message_row_id", "parent_message_row_id", "association_type"):
            if kind == ALBUM_MEMBER:
                parents[child] = parent
                self.members_of[parent].append(child)
            elif kind in DUPLICATE_OF:
                parents[child] = parent
                self.duplicates[parent].append(child)
        self.parents = parents
        self.by_row: dict[int, tuple] = {}
        mine = Counter()
        groups = defaultdict(list)
        for row in self.backup.rows("message", "_id", "chat_row_id", "from_me", "key_id", "sender_jid_row_id", "status",
                                    "timestamp", "message_type", "text_data", "starred", "sort_id"):
            key = self.chat_key.get(row[1])
            if key is None or row[7] is None or not row[6]:
                continue
            self.by_row[row[0]] = row
            if row[2] and row[7] != 7 and row[4]:
                mine[self.people.key(row[4])] += 1
            groups[key].append(row)
        mine.pop(None, None)
        self.me = self.people.number(mine.most_common(1)[0][0]) if mine else None
        for key, rows in groups.items():
            # A child whose parent is gone from the backup stays visible on its own.
            rows[:] = [r for r in rows if self.parents.get(r[0]) not in self.by_row and (r[7] != 7 or self._system(r))]
            rows.sort(key=lambda r: (r[6], r[10] or r[0]))
        return {key: rows for key, rows in groups.items() if any(
            r[7] != 7 or (self.chats[key]["kind"] == "group" and self.actions.get(r[0]) != 67) for r in rows)}

    def _root(self, row: int) -> int:
        seen = set()
        while row in self.parents and self.parents[row] in self.by_row and row not in seen:
            seen.add(row)
            row = self.parents[row]
        return row

    def _assign_ids(self, groups: dict[str, list]) -> None:
        self.final: dict[int, int] = {}
        number = 0
        for rows in groups.values():
            for row in rows:
                number += 1
                self.final[row[0]] = number
        self.by_key = {}
        source_of_key = {}
        for row in self.by_row.values():
            final = self.final.get(self._root(row[0]))
            if row[3] and final:
                self.by_key.setdefault(row[3], final)
                source_of_key.setdefault(row[3], row[0])
        # A reply carries a preview of the photo it quotes, which may outlive the photo.
        for source, quote in self.quotes.items():
            original = source_of_key.get(quote[0])
            if original in self.media and source in self.quote_thumbs:
                self.thumbs.setdefault(original, self.quote_thumbs[source])

    def _system(self, row: tuple) -> str | None:
        source = row[0]
        targets = [p for p in (self.people.get(j) for j in self.targets.get(source, [])) if p]
        text = _system_text(self.actions.get(source, -1), self.people.get(row[4]), targets, row[8], self.blocked.get(source))
        if text and source in self.renumbered:
            old, new = (self.people.get(j) for j in self.renumbered[source])
            return text.replace("{old}", f"{{{old}}}").replace("{new}", f"{{{new}}}") if old and new else None
        return None if text and "{old}" in text else text

    def _thumb(self, name: str, image: bytes | None) -> bool:
        if not image:
            return False
        self.target.execute("INSERT OR REPLACE INTO thumbs VALUES (?, ?)", (name, image))
        return True

    def _add_media(self, source: int, chat: int, message: int, kind: str, once: bool = False) -> dict | None:
        record = self.media.get(source)
        if not record:
            return None
        path, mime, name, size, width, height, duration, digest, _, pages = record
        path = self.files.find(size, path, *self.other_paths[source])
        # WhatsApp stores HD and motion copies separately; use one if the main file is gone.
        for copy in self.duplicates.get(source, []):
            other = self.media.get(copy)
            if not path and other and (found := self.files.find(other[3], other[0], *self.other_paths[copy])):
                path, mime = found, other[1] or mime
                kind = "video" if (mime or "").startswith("video/") else kind
        thumb = self._thumb(f"m{source}", self.thumbs.get(source) or self.hash_thumbs.get(digest))
        waveform = self.waveforms.get(source)
        item = _compact({
            "id": source, "kind": kind, "ok": bool(path), "mime": mime, "name": name or (Path(path).name if path and kind == "document" else None),
            "size": size, "w": width, "h": height, "dur": duration, "thumb": thumb, "once": once, "pages": pages if kind == "document" else None,
            "wave": base64.b64encode(waveform).decode() if waveform else None,
        })
        self.target.execute("INSERT OR REPLACE INTO media VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                            (source, chat, message, kind, path, mime, item.get("name"), json.dumps(item, ensure_ascii=False, separators=(",", ":"))))
        return item

    def _kind(self, message_type: int, source: int) -> str:
        kind = KINDS.get(message_type)
        if kind:
            return kind
        mime = (self.media.get(source) or (None, None))[1] or ""
        prefix = mime.split("/")[0]
        if prefix in {"image", "video", "audio"}:
            return prefix
        return "document" if mime else "text"

    def _quote(self, source: int) -> dict | None:
        quote = self.quotes.get(source)
        if not quote:
            return None
        key, from_me, sender, kind, text = quote
        label = KINDS.get(kind, "text")
        target = self.by_key.get(key)
        return _compact({
            "id": target, "me": bool(from_me), "p": None if from_me else self.people.get(sender), "kind": label,
            "text": text or (self.quote_names.get(source) if label == "document" else None),
            "thumb": self._thumb(f"q{source}", self.quote_thumbs.get(source)) and source,
        })

    def _call(self, call: int | None) -> dict | None:
        record = self.calls.get(call)
        if not record:
            return None
        _, from_me, _, video, duration, result, group = record
        answered = result == 5 or bool(duration)
        outcome = "answered" if answered else ("unanswered" if from_me else "declined" if result == 4 else "missed")
        return _compact({"me": bool(from_me), "video": bool(video), "dur": duration if answered else None, "result": outcome, "group": bool(group and group > 0)})

    def _message(self, row: tuple, chat: int, number: int) -> tuple[dict, str, str | None]:
        source, _, from_me, _, sender, status, timestamp, kind_number, text, _, _ = row
        data: dict[str, Any] = {"t": timestamp / 1000}
        if kind_number == 7:
            data.update(kind="system", text=self._system(row))
            return data, "", None
        kind = self._kind(kind_number, source)
        media: list[dict] = []
        searchable: list[str] = []
        if kind == "album":
            children = sorted(self.members_of.get(source, []))
            for child in children:
                child_row = self.by_row.get(child)
                if not child_row or KINDS.get(child_row[7]) == "deleted":
                    continue
                if child_row[8] and not text:
                    text = child_row[8]
                item = self._add_media(child, chat, number, self._kind(child_row[7], child))
                if item:
                    media.append(item)
        elif kind in MEDIA_KINDS:
            item = self._add_media(source, chat, number, kind, kind_number in VIEW_ONCE)
            if item:
                media.append(item)
                kind = item["kind"]
                searchable.append(item.get("name", "") if kind == "document" else "")
                text = text or self.media[source][8]
                if kind == "document" and text == item.get("name"):
                    text = None
        text = text or self.templates.get(source)
        if kind in {"deleted", "waiting", "call"}:
            text = None
        elif kind == "text" and not text:
            kind = "unknown"

        votes = [{"name": name, "by": [self.person(w) for w in who]} for name, who in self.polls.get(source, [])]
        searchable += [v["name"] or "" for v in votes]
        cards = [{"name": c["name"], "phones": [p["label"] for p in c["phones"]], "p": next((self.people.mentioned(p["id"]) for p in c["phones"]), None)}
                 for raw in self.vcards.get(source, []) for c in parse_vcards(raw or "")]
        searchable += [c["name"] for c in cards]
        location = self.locations.get(source) if kind == "location" else None
        link = self.links.get(source) if kind == "text" else None
        event = self.events.get(source)
        if event:
            text = text or event[0]
        quote = self._quote(source)
        mentions = {d: p for d in set(_MENTION.findall(f"{text or ''} {(quote or {}).get('text', '')}")) if (p := self.people.mentioned(d))}
        url = _URL.search(text or "")
        score = self.forwarded.get(source)
        admin = self.people.get(self.revoked_by.get(source)) if kind == "deleted" else None
        incoming = None if from_me else self.people.get(sender)
        data.update(_compact({
            "kind": kind, "text": text, "me": bool(from_me), "p": incoming, "status": STATUS.get(status) if from_me else None,
            "star": bool(row[9]), "edited": source in self.edited, "recalled": source in self.backup.recalled, "pinned": source in self.pinned,
            "fwd": None if score is None else 2 if score >= 5 else 1,
            "quote": quote, "media": media,
            "album": self.albums.get(source) if kind == "album" else None,
            "reactions": [[emoji, self.person(who)] for who, emoji in self.reactions.get(source, {}).items() if emoji],
            "poll": votes, "cards": cards,
            "loc": _compact({"lat": location[0], "lng": location[1], "name": location[2], "address": location[3]}) if location else None,
            "call": self._call(self.call_of.get(source)) if kind == "call" else None,
            "event": _compact({"start": event[2] / 1000 if event[2] else None, "about": event[1], "place": event[3]}) if event else None,
            "link": _compact({"url": link[0], "title": link[1], "about": link[2], "thumb": self._thumb(f"m{source}", self.thumbs.get(source)) and source})
                    if link and link[0] and (link[1] or link[2]) else None,
            "admin": admin, "mentions": mentions,
        }))
        searchable += [text or "", (location or ("",) * 4)[2] or "", (link or ("",) * 3)[1] or ""]
        return data, "\n".join(s for s in searchable if s), url[0] if url else None

    def _write_chats(self, groups: dict[str, list]) -> dict[str, int]:
        photos = {i: new for i, new in self.backup.rows("message_system_photo_change", "message_row_id", "new_photo")}
        members = _group(self.backup.rows("group_participant_user", "group_jid_row_id", "user_jid_row_id", "rank"))
        descriptions = {i for i, action in self.actions.items() if action == 27}
        total = 0
        for number, (key, rows) in enumerate(groups.items(), 1):
            chat = self.chats[key]
            first = self.final[rows[0][0]]
            avatar = description = last_ts = None
            preview = first
            for row in rows:
                final = self.final[row[0]]
                data, body, url = self._message(row, number, final)
                self.target.execute("INSERT INTO messages VALUES (?, ?, ?, ?, ?, ?)",
                                    (final, number, data["t"], int(bool(row[9])), url, json.dumps(data, ensure_ascii=False, separators=(",", ":"))))
                if body:
                    self.target.execute("INSERT INTO search(rowid, body) VALUES (?, ?)", (final, body))
                if row[7] != 7 or last_ts is None:
                    last_ts, preview = data["t"], final
                if row[0] in photos:
                    avatar = photos[row[0]]
                if row[0] in descriptions:
                    description = row[8]
            if chat["kind"] == "group":
                seen = {}
                for jid in chat["jids"]:
                    for person, rank in members.get(jid, []):
                        who = self.people.get(person)
                        if who:
                            seen[who] = max(rank or 0, seen.get(who, 0))
                self.target.executemany("INSERT INTO members VALUES (?, ?, ?)", ((number, who, rank) for who, rank in seen.items()))
            self.target.execute("INSERT INTO chats VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)", (
                number, key, chat["kind"], chat["name"], chat["person"], chat["archived"], chat["locked"], chat["favorite"],
                chat["created"], description, avatar, first, self.final[rows[-1][0]], sum(r[7] != 7 for r in rows), last_ts, preview))
            total += len(rows)
        return {"chats": len(groups), "messages": total}

    def _write_calls(self) -> None:
        joined = _group(self.backup.rows("call_log_participant_v2", "call_log_row_id", "jid_row_id"))
        chat_ids = dict(self.target.execute("SELECT jid, id FROM chats"))
        for call, (jid, _, timestamp, *_rest, group) in self.calls.items():
            group_key = self.people.jids.get(group, ("", "", None))[2] if group and group > 0 else None
            person = self.people.key(jid)
            data = self._call(call) | _compact({
                "t": timestamp / 1000, "p": self.people.number(person), "chat": chat_ids.get(group_key or person),
                "with": [self.people.get(j) for j in joined.get(call, [])],
            })
            self.target.execute("INSERT INTO calls VALUES (?, ?, ?)", (call, timestamp / 1000, json.dumps(data, ensure_ascii=False)))


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("profile", nargs="*", help="profiles to import (default: all)")
    parser.add_argument("--content-root", type=Path, default=CONTENT_ROOT)
    args = parser.parse_args()
    for old in args.content_root.glob("*/WhatsApp"):
        print(f"Skipped {old.parent}: move it into a profile folder, like {args.content_root / 'me' / old.parent.name}", file=sys.stderr)
    profiles = {p.name: p for p in find_profiles(args.content_root)}
    if unknown := [name for name in args.profile if name not in profiles]:
        raise SystemExit(f"No backups for {', '.join(unknown)}. Profiles: {', '.join(profiles) or 'none'}")
    if not profiles:
        raise SystemExit(f"No backups yet. Put one in {args.content_root}/<profile>/<backup>/WhatsApp")
    for name in args.profile or profiles:
        started = time.time()
        stats = build(profiles[name], log=print)
        print(f"{name}: " + ", ".join(f"{value:,} {label}" for label, value in stats.items()) + f" in {time.time() - started:.0f}s")


if __name__ == "__main__":
    main()
