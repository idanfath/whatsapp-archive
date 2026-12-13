"""Read msgstore backups, and combine several from one account into one."""

from __future__ import annotations

import hashlib
import hmac
import re
import sqlite3
import zlib
from pathlib import Path
from typing import Hashable, Iterable, Iterator

# Row IDs of older backups are moved up by this much, so they never collide with newer ones.
STEP = 1 << 32
DELETED = {15, 64}
SYSTEM, WAITING = 7, 11

# What "_id" counts in the tables that have one.
ENTITIES = {"jid": "jid", "chat": "chat", "message": "message", "call_log": "call",
            "message_add_on": "add_on", "message_poll_option": "option"}
# Columns that point to a row somewhere else.
REFERENCES = {
    "jid_row_id": "jid", "lid_row_id": "jid", "user_jid_row_id": "jid", "sender_jid_row_id": "jid", "group_jid_row_id": "jid",
    "admin_jid_row_id": "jid", "old_jid_row_id": "jid", "new_jid_row_id": "jid", "chat_row_id": "chat",
    "message_row_id": "message", "child_message_row_id": "message", "parent_message_row_id": "message",
    "call_log_row_id": "call", "message_add_on_row_id": "add_on", "message_poll_option_id": "option",
}
# Tables that describe a message, and the column naming it. Their rows come from the backup that supplies the message.
OF_MESSAGE = {"message_association": "child_message_row_id", "message_add_on": "parent_message_row_id"} | dict.fromkeys((
    "message_media", "message_thumbnail", "message_quoted", "message_quoted_text", "message_quoted_media", "audio_data",
    "message_text", "message_location", "message_vcard", "message_forwarded", "message_edit_info", "message_system",
    "message_system_chat_participant", "message_system_number_change", "message_system_block_contact",
    "message_system_photo_change", "message_revoked", "message_album", "message_template", "message_event",
    "message_call_log", "message_poll_option"), "message_row_id")
OTHERS = {"jid", "jid_map", "lid_display_name", "chat", "newsletter", "favorite", "message", "call_log", "call_log_participant_v2",
          "group_participant_user", "media_hash_thumbnail", "message_add_on_reaction", "message_add_on_pin_in_chat",
          "message_add_on_poll_vote_selected_option"}
TABLES = OTHERS | set(OF_MESSAGE)


def read_backup(path: Path, key_file: Path) -> bytes:
    """Return a plain SQLite file from msgstore.db or msgstore.db.crypt15."""

    raw = path.read_bytes()
    if raw.startswith(b"SQLite format 3\0"):
        return raw
    try:
        from Crypto.Cipher import AES
    except ModuleNotFoundError:
        raise SystemExit("Missing pycryptodome. Run: uv run engine/importer.py") from None
    if not key_file.is_file():
        raise SystemExit(f"Put the 64-digit backup key in {key_file}")
    root = bytes.fromhex(re.sub(r"\s", "", key_file.read_text()))
    derived = hmac.new(b"\0" * 32, root, hashlib.sha256).digest()
    key = hmac.new(derived, b"backup encryption\x01", hashlib.sha256).digest()
    cipher = AES.new(key, AES.MODE_GCM, nonce=raw[8:24])
    try:
        return zlib.decompress(cipher.decrypt_and_verify(raw[raw[0] + 2 : -32], raw[-32:-16]))
    except ValueError:
        raise SystemExit(f"{key_file} does not match {path}") from None


class Backup:
    """Read access to msgstore that tolerates tables and columns missing in other app versions."""

    def __init__(self, image: bytes, name: str = ""):
        self.name = name
        self.db = sqlite3.connect(":memory:")
        self.db.text_factory = lambda value: value.decode("utf-8", "replace")
        self.db.execute("ATTACH ':memory:' AS image")
        # Bytes 18-19 switch the file from WAL to rollback mode, which in-memory databases need.
        self.db.deserialize(image[:18] + b"\1\1" + image[20:], name="image")
        # Most of the file is delivery receipts. Keeping only what is used lets many backups fit in memory.
        self.columns = {}
        for table in TABLES:
            self.columns[table] = {row[1] for row in self.db.execute(f'PRAGMA image.table_info("{table}")')}
            if self.columns[table]:
                self.db.execute(f'CREATE TABLE main."{table}" AS SELECT * FROM image."{table}"')
        self.db.commit()
        self.db.execute("DETACH image")
        self.latest = max((t for t, in self.rows("message", "timestamp") if isinstance(t, int)), default=0)

    def rows(self, table: str, *columns: str) -> Iterator[tuple]:
        present = self.columns[table]
        if not present:
            return iter(())
        fields = ", ".join(f'"{c}"' if c in present else "NULL" for c in columns)
        return self.db.execute(f'SELECT {fields} FROM "{table}"')


class Merged:
    """Several backups of one account that read like a single one.

    A message in more than one backup comes from the newest, unless it was deleted for everyone there and an older
    backup still has it. Everything gone from newer backups comes from the newest one that still has it.
    """

    def __init__(self, backups: Iterable[Backup]):
        self.backups = sorted(backups, key=lambda b: b.latest, reverse=True)
        self.maps: list[dict[str, dict[int, int]]] = []
        self.owner: dict[str, dict[int, int]] = {entity: {} for entity in ENTITIES.values()}
        self._known: dict[str, dict[Hashable, int]] = {entity: {} for entity in ENTITIES.values()}
        self.recalled: set[int] = set()  # messages deleted for everyone after the backup they come from

        jids = [{i: (user or "", server or "", raw or f"{user}@{server}") for i, user, server, raw in
                 backup.rows("jid", "_id", "user", "server", "raw_string")} for backup in self.backups]
        phones = {}
        for backup, names in zip(reversed(self.backups), reversed(jids)):
            for lid, phone in backup.rows("jid_map", "lid_row_id", "jid_row_id"):
                if lid in names and phone in names:
                    phones[names[lid][0]] = names[phone][0]

        kinds: dict[int, int] = {}
        for index, (backup, names) in enumerate(zip(self.backups, jids)):
            def who(jid: int | None) -> Hashable:
                """The same for the phone and private (LID) identity of one person."""
                user, server, raw = names.get(jid, ("", "", None))
                return phones.get(user, user) if server in {"s.whatsapp.net", "lid", "hosted", "hosted.lid"} else raw

            self.maps.append({})
            self._match("jid", ((i, raw) for i, (_, _, raw) in names.items()))
            chats = {i: who(jid) for i, jid in backup.rows("chat", "_id", "jid_row_id")}
            self._match("chat", chats.items())
            self._match("call", ((i, (who(jid), bool(me), at, who(group))) for i, jid, me, at, group in
                                 backup.rows("call_log", "_id", "jid_row_id", "from_me", "timestamp", "group_jid_row_id")))
            for table in ("message_add_on", "message_poll_option"):
                self.maps[index][ENTITIES[table]] = {i: i + index * STEP for i, in backup.rows(table, "_id")}
            messages = {i: ((chats.get(chat), bool(me), key or at), kind) for i, chat, me, key, at, kind in
                        backup.rows("message", "_id", "chat_row_id", "from_me", "key_id", "timestamp", "message_type")}
            self._match("message", ((i, identity) for i, (identity, _) in messages.items()))
            for i, (_, kind) in messages.items():
                merged = self.maps[index]["message"][i]
                if kinds.setdefault(merged, kind) in DELETED and kind not in DELETED | {SYSTEM, WAITING}:
                    kinds[merged] = kind
                    self.owner["message"][merged] = index
                    self.recalled.add(merged)

    def _match(self, entity: str, rows: Iterable[tuple[int, Hashable]]) -> None:
        """Give each row of the backup being added the ID it has in the merged result."""

        index = len(self.maps) - 1
        known, owner, fresh, ids = self._known[entity], self.owner[entity], {}, {}
        for i, key in rows:
            if key not in known:
                fresh.setdefault(key, i + index * STEP)
                owner[i + index * STEP] = index
            ids[i] = known.get(key, i + index * STEP)
        known.update(fresh)
        self.maps[index][entity] = ids

    def _translated(self, index: int, table: str, columns: tuple[str, ...]) -> Iterator[tuple]:
        maps = [self.maps[index].get(ENTITIES.get(table) if c == "_id" else REFERENCES.get(c)) for c in columns]
        for row in self.backups[index].rows(table, *columns):
            yield tuple(value if ids is None else ids.get(value) for value, ids in zip(row, maps))

    def rows(self, table: str, *columns: str) -> Iterator[tuple]:
        # Oldest first, so that where rows still overlap (names, number links) the newest is read last and wins.
        order = range(len(self.backups) - 1, -1, -1)
        if table == "favorite":
            order = [0]
        elif table == "group_participant_user":
            # A group's members come from the newest backup that lists any.
            source = {group: index for index in order for group, in self._translated(index, table, ("group_jid_row_id",))}
            for index in order:
                for group, *row in self._translated(index, table, ("group_jid_row_id", *columns)):
                    if source[group] == index:
                        yield tuple(row)
            return
        column = OF_MESSAGE.get(table)
        owner = self.owner["message"] if column else self.owner.get(ENTITIES.get(table))
        if not owner:
            for index in order:
                yield from self._translated(index, table, columns)
            return
        for index in order:
            for item, *row in self._translated(index, table, (column or "_id", *columns)):
                if owner.get(item) == index:
                    yield tuple(row)

    def spare(self, table: str, *columns: str) -> Iterator[tuple]:
        """Rows about a message from the other backups that also have it, newest first."""

        for index in range(len(self.backups)):
            for item, *row in self._translated(index, table, (OF_MESSAGE[table], *columns)):
                if self.owner["message"].get(item) not in (None, index):
                    yield tuple(row)

    def summary(self) -> list[dict]:
        """What each backup holds, and how many messages only it supplies."""

        supplied = [0] * len(self.backups)
        for index in self.owner["message"].values():
            supplied[index] += 1
        return [{"name": b.name, "latest": b.latest / 1000, "messages": len(self.maps[i]["message"]), "supplied": supplied[i]}
                for i, b in enumerate(self.backups)]

    def close(self) -> None:
        for backup in self.backups:
            backup.db.close()
