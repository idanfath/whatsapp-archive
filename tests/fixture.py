"""Build a small, made-up WhatsApp backup with the tables the importer reads."""

from __future__ import annotations

import base64
import sqlite3
from pathlib import Path

PNG = base64.b64decode("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=")
DAY = 86_400_000
START = 1_700_000_000_000
LONG_CHAT = 500

TABLES = {
    "jid": "_id user server raw_string",
    "jid_map": "lid_row_id jid_row_id",
    "chat": "_id jid_row_id subject created_timestamp archived chat_lock",
    "message": "_id chat_row_id from_me key_id sender_jid_row_id status timestamp message_type text_data starred sort_id",
    "message_media": "message_row_id file_path mime_type media_name file_length width height media_duration file_hash media_caption page_count",
    "message_thumbnail": "message_row_id thumbnail",
    "message_quoted": "message_row_id key_id from_me sender_jid_row_id message_type text_data",
    "message_quoted_media": "message_row_id thumbnail media_name",
    "message_text": "message_row_id url page_title description",
    "message_system": "message_row_id action_type",
    "message_system_chat_participant": "message_row_id user_jid_row_id",
    "message_association": "child_message_row_id parent_message_row_id association_type",
    "message_album": "message_row_id image_count video_count",
    "message_add_on": "_id parent_message_row_id message_add_on_type from_me sender_jid_row_id timestamp",
    "message_add_on_reaction": "message_add_on_row_id reaction",
    "message_poll_option": "_id message_row_id option_name",
    "message_add_on_poll_vote_selected_option": "message_add_on_row_id message_poll_option_id",
    "message_vcard": "message_row_id vcard",
    "message_call_log": "message_row_id call_log_row_id",
    "call_log": "_id jid_row_id from_me timestamp video_call duration call_result group_jid_row_id",
    "group_participant_user": "group_jid_row_id user_jid_row_id rank",
    "favorite": "jid_row_id",
    "audio_data": "message_row_id waveform",
    "message_location": "message_row_id latitude longitude place_name place_address",
    "message_edit_info": "message_row_id",
    "message_forwarded": "message_row_id forward_score",
    "message_system_photo_change": "message_row_id new_photo",
}

ME, ALICE, ALICE_LID, BOB, GROUP, LOCKED = 1, 2, 3, 4, 5, 6


def new_database(source: Path):
    """Create an empty message database and return it with a function that fills its tables."""

    (source / "Databases").mkdir(parents=True)
    db = sqlite3.connect(source / "Databases" / "msgstore.db")
    for table, columns in TABLES.items():
        db.execute(f"CREATE TABLE {table} ({', '.join(columns.split())})")

    def add(table: str, *rows: tuple) -> None:
        db.executemany(f"INSERT INTO {table} VALUES ({', '.join('?' * len(TABLES[table].split()))})", rows)

    return db, add


def create(profile: Path) -> None:
    source = profile / "Phone" / "WhatsApp"
    images = source / "Media" / "WhatsApp Images"
    images.mkdir(parents=True)
    (source / "key.txt").write_text("0" * 64)
    (images / "photo.png").write_bytes(PNG)
    (images / "hd.png").write_bytes(PNG)
    (images / "page.html").write_text("<script>alert(1)</script>")
    contacts = profile / "contacts"
    contacts.mkdir()
    (contacts / "contacts.vcf").write_text(
        "BEGIN:VCARD\nFN:Alice\nTEL;waid=62811:+62 811\nEND:VCARD\nBEGIN:VCARD\nFN:Locked Friend\nTEL:0899\nEND:VCARD\n")

    db, add = new_database(source)
    add("jid", (ME, "62800", "s.whatsapp.net", "62800@s.whatsapp.net"), (ALICE, "62811", "s.whatsapp.net", "62811@s.whatsapp.net"),
        (ALICE_LID, "999111", "lid", "999111@lid"), (BOB, "62822", "s.whatsapp.net", "62822@s.whatsapp.net"),
        (GROUP, "123", "g.us", "123@g.us"), (LOCKED, "62899", "s.whatsapp.net", "62899@s.whatsapp.net"))
    add("jid_map", (ALICE_LID, ALICE))
    # Alice has two chat rows, one per identity; they are one conversation.
    add("chat", (1, ALICE, None, None, 0, 0), (2, ALICE_LID, None, None, 0, 0), (3, GROUP, "Book club", START, 0, 0), (4, LOCKED, None, None, 0, 1))
    add("group_participant_user", (GROUP, ME, 0), (GROUP, ALICE_LID, 2), (GROUP, BOB, 0))

    def message(row, chat, kind, text=None, me=0, sender=None, at=0, status=0, star=0):
        add("message", (row, chat, me, f"key{row}", sender, status, START + at, kind, text, star, row))

    message(1, 1, 0, "Hello from the phone number", at=1000)
    message(2, 2, 0, "Hello from the private ID", at=2000)
    message(3, 1, 0, "My *bold* reply", me=1, at=3000, status=13, star=1)
    add("message_text", (1, "javascript:alert(1)", "Unsafe preview", None), (2, "https://www.example.com/a", "Safe preview", None))
    message(4, 4, 0, "secret words", at=1000)

    message(10, 3, 7, me=1, sender=ALICE_LID, at=0)
    add("message_system", (10, 12))
    add("message_system_chat_participant", (10, BOB))
    message(11, 3, 1, "Look <img src=x onerror=alert(1)>", sender=ALICE_LID, at=1000)
    add("message_media", (11, "Media/WhatsApp Images/gone.png", "image/png", None, 10, 100, 80, None, None, None, None))
    message(12, 3, 1, sender=ALICE_LID, at=1000)
    add("message_media", (12, "Media/WhatsApp Images/hd.png", "image/png", None, 10, 100, 80, None, None, None, None))
    add("message_association", (12, 11, 12))
    message(13, 3, 99, sender=BOB, at=2000)
    add("message_album", (13, 2, 0))
    for row in (14, 15):
        message(row, 3, 1, sender=BOB, at=2000)
        add("message_media", (row, "Media/WhatsApp Images/photo.png", "image/png", None, 10, 100, 80, None, None, None, None))
        add("message_association", (row, 13, 2))
    message(16, 3, 0, "Nice one @999111", me=1, sender=ME, at=3000, status=5)
    add("message_quoted", (16, "key14", 0, BOB, 1, None))
    add("message_add_on", (1, 16, 56, 0, ALICE_LID, 1), (2, 16, 56, 0, ALICE_LID, 2), (3, 17, 67, 1, None, 1), (4, 17, 67, 0, BOB, 1))
    add("message_add_on_reaction", (1, "👍"), (2, "❤️"))
    message(17, 3, 66, "Where next?", sender=BOB, at=4000)
    add("message_poll_option", (1, 17, "Library"), (2, 17, "Cafe"))
    add("message_add_on_poll_vote_selected_option", (3, 2), (4, 2))
    message(18, 3, 9, sender=BOB, at=5000)
    add("message_media", (18, "Media/WhatsApp Images/page.html", "text/html", "page.html", 25, None, None, None, None, None, None))
    message(19, 3, 9, sender=BOB, at=6000)
    add("message_media", (19, "Media/../key.txt", "text/plain", "key.txt", 64, None, None, None, None, None, None))
    message(20, 3, 15, me=0, sender=BOB, at=7000)
    for index in range(LONG_CHAT):
        message(100 + index, 3, 0, f"Chapter {index}", sender=BOB if index % 2 else ALICE_LID, at=DAY + index * DAY // 10)

    message(30, 1, 90, me=0, at=4000)
    add("message_call_log", (30, 1))
    add("call_log", (1, ALICE, 0, START + 4000, 0, 0, 2, None), (2, ALICE, 1, START + 5000, 1, 65, 5, None))
    db.commit()
    db.close()


def create_older(profile: Path) -> None:
    """Add an earlier backup of the same account. Its row numbers mean other things than in the newer one."""

    source = profile / "Old phone" / "WhatsApp"
    images = source / "Media" / "WhatsApp Images"
    images.mkdir(parents=True)
    (images / "gone.png").write_bytes(PNG)
    db, add = new_database(source)
    me, bob, alice, carol, group = range(1, 6)
    add("jid", (me, "62800", "s.whatsapp.net", "62800@s.whatsapp.net"), (bob, "62822", "s.whatsapp.net", "62822@s.whatsapp.net"),
        (alice, "62811", "s.whatsapp.net", "62811@s.whatsapp.net"), (carol, "62833", "s.whatsapp.net", "62833@s.whatsapp.net"),
        (group, "123", "g.us", "123@g.us"))
    add("chat", (1, group, "Old club name", START, 1, 0), (2, alice, None, None, 0, 0), (3, carol, None, None, 0, 0))
    add("group_participant_user", (group, me, 0), (group, carol, 0))

    def message(row, chat, kind, key, text=None, me=0, sender=None, at=0):
        add("message", (row, chat, me, key, sender, 0, START + at, kind, text, 0, row))

    message(1, 2, 0, "key1", "Before an edit", at=1000)
    message(2, 2, 0, "cleared", "Cleared on the new phone", at=1500)
    message(3, 3, 0, "carol", "Only the old phone had this chat", at=100)
    message(4, 1, 1, "key11", "Look <img src=x onerror=alert(1)>", sender=alice, at=1000)
    add("message_media", (4, "Media/WhatsApp Images/gone.png", "image/png", None, len(PNG), 100, 80, None, None, None, None))
    message(11, 1, 0, "key20", "Wrong group, sorry", sender=bob, at=7000)
    add("message_quoted", (11, "key14", 0, bob, 1, None))
    message(12, 1, 66, "key17", "Where next?", sender=bob, at=4000)
    add("message_poll_option", (1, 12, "Library"), (2, 12, "Cafe"))
    add("message_add_on", (1, 11, 56, 0, carol, 1), (2, 12, 67, 0, carol, 1))
    add("message_add_on_reaction", (1, "😂"))
    add("message_add_on_poll_vote_selected_option", (2, 1))
    add("call_log", (1, carol, 0, START + 50, 0, 9, 5, None), (2, alice, 0, START + 4000, 0, 0, 2, None))
    db.commit()
    db.close()
