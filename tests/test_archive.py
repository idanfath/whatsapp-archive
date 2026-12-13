import json
import sqlite3
import stat
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from engine.contacts import load_contacts, normalize_phone, parse_vcards
from engine.importer import build
from engine.server import make_server
from tests import fixture


class ContactTests(unittest.TestCase):
    def test_every_card_in_a_file_keeps_its_own_number(self):
        cards = list(parse_vcards("BEGIN:VCARD\r\nN:Doe;Jo;;;\r\nitem1.TEL:+1 555\r\nEND:VCARD\r\nBEGIN:VCARD\r\nFN:Bo\\, Jr\r\nTEL;waid=44:+4 4\r\nEND:VCARD"))
        self.assertEqual([(c["name"], c["phones"][0]["id"]) for c in cards], [("Jo Doe", "1555"), ("Bo, Jr", "44")])

    def test_local_numbers_get_the_country_code(self):
        self.assertEqual(normalize_phone("0813-1127"), "628131127")
        self.assertEqual(normalize_phone("+62 813-1127"), "628131127")
        self.assertEqual(normalize_phone("0065 12"), "6512")


class ArchiveTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temporary = tempfile.TemporaryDirectory()
        cls.content = Path(cls.temporary.name)
        fixture.create(cls.content)
        build(cls.content)
        cls.server = make_server(port=0, content_root=cls.content)
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()
        cls.base = f"http://127.0.0.1:{cls.server.server_port}"
        cls.boot = cls.api("bootstrap")
        cls.people = {p[1]: int(i) for i, p in cls.boot["people"].items()}
        cls.chats = {c["jid"]: c for c in cls.boot["chats"]}
        cls.group = cls.chats["123@g.us"]
        cls.start = cls.api("messages", chat=cls.group["id"], around=cls.group["first"], limit=40)["messages"]

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.temporary.cleanup()

    @classmethod
    def get(cls, path, **headers):
        return urlopen(Request(cls.base + path, headers={k.replace("_", "-"): v for k, v in headers.items()}))

    @classmethod
    def api(cls, name, **query):
        return json.load(cls.get(f"/api/{name}?{urlencode(query)}"))

    def assertStatus(self, status, path, **headers):
        with self.assertRaises(HTTPError) as caught:
            self.get(path, **headers)
        self.assertEqual(caught.exception.code, status)
        caught.exception.close()

    def of_kind(self, kind):
        return next(m for m in self.start if m["kind"] == kind)

    def test_archive_is_private_to_the_user(self):
        self.assertEqual(stat.S_IMODE((self.content / "archive.sqlite3").stat().st_mode), 0o600)
        self.assertFalse((self.content / "archive.sqlite3.tmp").exists())

    def test_phone_and_private_identities_become_one_chat(self):
        alice = self.chats["62811"]
        messages = self.api("messages", chat=alice["id"])["messages"]
        self.assertEqual([m.get("text") for m in messages], ["Hello from the phone number", "Hello from the private ID", "My *bold* reply", None])
        self.assertEqual(self.boot["people"][str(alice["person"])], ["Alice", "62811", 1])
        self.assertEqual(messages[2]["status"], "read")
        self.assertEqual(messages[3]["call"]["result"], "missed")
        self.assertEqual(self.boot["me"], self.people["62800"])

    def test_system_events_and_mentions_name_people(self):
        self.assertEqual(self.of_kind("system")["text"], f"{{{self.people['62811']}}} added {{{self.people['62822']}}}")
        reply = next(m for m in self.start if m.get("quote"))
        self.assertEqual(reply["mentions"], {"999111": self.people["62811"]})

    def test_hd_copy_replaces_a_missing_photo_without_duplicating_it(self):
        photos = [m for m in self.start if m["kind"] == "image"]
        self.assertEqual(len(photos), 1)
        self.assertTrue(photos[0]["media"][0]["ok"])

    def test_album_is_one_message_and_replies_to_its_photos_find_it(self):
        album = self.of_kind("album")
        self.assertEqual(len(album["media"]), 2)
        self.assertEqual(next(m for m in self.start if m.get("quote"))["quote"]["id"], album["id"])

    def test_latest_reaction_and_poll_votes(self):
        self.assertEqual(next(m for m in self.start if m.get("reactions"))["reactions"], [["❤️", self.people["62811"]]])
        poll = self.of_kind("poll")["poll"]
        self.assertEqual([o["name"] for o in poll], ["Library", "Cafe"])
        self.assertEqual([len(o["by"]) for o in poll], [0, 2])

    def test_pages_cover_the_chat_without_gaps(self):
        chat, seen, before = self.group, [], None
        while True:
            page = self.api("messages", chat=chat["id"], limit=70, **({"before": before} if before else {}))
            seen = [m["id"] for m in page["messages"]] + seen
            if not page["older"]:
                break
            before = seen[0]
        self.assertEqual(seen, list(range(chat["first"], chat["final"] + 1)))
        after = self.api("messages", chat=chat["id"], after=seen[99], limit=10)
        self.assertEqual([m["id"] for m in after["messages"]], seen[100:110])
        self.assertTrue(after["older"] and after["newer"])

    def test_search(self):
        self.assertEqual(self.api("search", q="chapter 499")["messages"][0]["text"], "Chapter 499")
        self.assertEqual(self.api("search", q="cafe")["messages"][0]["kind"], "poll")
        self.assertEqual(len(self.api("search", q="Ch", limit=5)["messages"]), 5)
        self.assertEqual(self.api("search", q="%")["messages"], [])
        self.assertEqual(self.api("search", q='"quoted" OR')["messages"], [])
        self.assertEqual(self.api("search", q="chapter", limit=5)["next"], 5)

    def test_locked_chats_stay_out_of_global_search(self):
        locked = self.chats["62899"]
        self.assertEqual(self.boot["people"][str(locked["person"])][0], "Locked Friend")
        self.assertEqual(self.api("search", q="secret")["messages"], [])
        self.assertEqual(len(self.api("search", q="secret", chat=locked["id"])["messages"]), 1)

    def test_info_media_day_starred_and_calls(self):
        chat = self.group["id"]
        info = self.api("info", chat=chat)
        self.assertEqual(info["members"][0], [self.people["62811"], 2])
        self.assertEqual((info["media"], info["docs"]), (3, 1))
        self.assertEqual(len(self.api("media", chat=chat)["items"]), 3)
        day = self.api("day", chat=chat, ts=(fixture.START + fixture.DAY) // 1000)
        self.assertEqual(self.api("messages", chat=chat, around=day["id"], limit=1)["messages"][0]["text"], "Chapter 0")
        self.assertEqual(self.api("starred")["messages"][0]["text"], "My *bold* reply")
        self.assertEqual([c["result"] for c in self.api("calls")["calls"]], ["answered", "missed"])

    def test_files_stream_and_unsafe_types_only_download(self):
        photo = self.of_kind("image")["media"][0]["id"]
        response = self.get(f"/media/{photo}", Range="bytes=0-3")
        self.assertEqual((response.status, response.read()), (206, b"\x89PNG"))
        self.assertStatus(416, f"/media/{photo}", Range="bytes=999999-")
        page = next(m["media"][0] for m in self.start if m["kind"] == "document" and m["media"][0].get("ok"))
        response = self.get(f"/media/{page['id']}")
        self.assertEqual(response.headers["Content-Type"], "application/octet-stream")
        self.assertTrue(response.headers["Content-Disposition"].startswith("attachment"))

    def test_nothing_outside_the_archive_is_reachable(self):
        self.assertFalse(any(m["media"][0].get("ok") for m in self.start if m["kind"] == "document" and m["media"][0]["name"] == "key.txt"))
        for path in ("/content/Phone/WhatsApp/key.txt", "/media/19", "/assets/..%2f..%2fREADME.md", "/archive.sqlite3"):
            self.assertStatus(404, path)
        self.assertStatus(403, "/api/bootstrap", Host="evil.example")
        self.assertStatus(403, "/api/bootstrap", Sec_Fetch_Site="cross-site", Sec_Fetch_Mode="no-cors")

    def test_bad_requests(self):
        for path, status in (("/api/messages", 400), ("/api/messages?chat=x", 400), ("/api/messages?chat=9999", 404), ("/api/search?q=", 400), ("/api/nope", 404)):
            self.assertStatus(status, path)

    def test_failed_import_keeps_the_previous_archive(self):
        with tempfile.TemporaryDirectory() as temporary:
            content = Path(temporary)
            fixture.create(content)
            build(content)
            database = content / "Phone" / "WhatsApp" / "Databases" / "msgstore.db"
            with sqlite3.connect(database) as db:
                db.execute("UPDATE message SET timestamp = 'broken' WHERE _id = 1")
            before = (content / "archive.sqlite3").read_bytes()
            with self.assertRaises(Exception):
                build(content)
            self.assertEqual((content / "archive.sqlite3").read_bytes(), before)
            self.assertFalse((content / "archive.sqlite3.tmp").exists())


if __name__ == "__main__":
    unittest.main()
