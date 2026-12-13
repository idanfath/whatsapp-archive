"""Write two made-up accounts for the demo. The people, numbers and chats are invented."""

from __future__ import annotations

import math
import wave
from datetime import datetime
from pathlib import Path

from tests.fixture import new_database

HERE = Path(__file__).resolve().parent
OLDER = "11-30 21:00"  # when the older backup was made
TEXT, IMAGE, AUDIO, LOCATION, SYSTEM, DOCUMENT, DELETED, POLL, CALL, ALBUM = 0, 1, 2, 5, 7, 9, 15, 66, 90, 99
PDF = (b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n"
       b"3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF")

PEOPLE = {"me": "Alex", "maya": "Maya", "dimas": "Dimas", "sinta": "Sinta", "bayu": "Bayu", "mum": "Mum", "dad": "Dad",
          "piano": "Mrs. Hartono (piano)", "nadia": "Nadia", "rio": "Rio from the workshop", "courier": None}
NUMBERS = {who: f"1202555{100 + index:04}" for index, who in enumerate(PEOPLE)}

# (id, name, members, options). A chat without a name is with the person of the same id.
CHATS = [
    ("trip", "Bromo sunrise 🌋", ["maya", "me", "dimas", "sinta", "bayu"], {"favorite": 1}),
    ("maya", None, [], {"favorite": 1}),
    ("family", "Family", ["mum", "dad", "nadia", "me"], {}),
    ("dimas", None, [], {}),
    ("coffee", "Saturday coffee", ["sinta", "rio", "me", "dimas"], {}),
    ("mum", None, [], {}),
    ("studio", "Studio move", ["rio", "me", "bayu"], {}),
    ("sinta", None, [], {}),
    ("piano", None, [], {}),
    ("courier", None, [], {}),
    ("dad", None, [], {}),
    ("bayu", None, [], {}),
    ("rio", None, [], {"archived": 1}),
    ("nadia", None, [], {"archived": 1}),
]
AVATARS = {"trip", "maya", "dad", "mum", "coffee", "dimas", "sinta", "piano", "family", "studio", "bayu"}

# (chat, sender, time, text, options)
MESSAGES = [
    ("trip", "maya", "11-21 19:02", "Bromo sunrise 🌋", {"kind": SYSTEM, "action": 11}),
    ("trip", "maya", "11-21 19:02", None, {"kind": SYSTEM, "action": 12, "targets": ["me", "dimas", "sinta", "bayu"]}),
    ("trip", "maya", "11-21 19:04", "Ok it's official. Bromo, second weekend of December. Who's in?", {"react": [("🙌", "me"), ("🙌", "sinta"), ("🔥", "dimas")]}),
    ("trip", "dimas", "11-21 19:06", "In. I can drive", {}),
    ("trip", "sinta", "11-21 19:11", "In, if somebody lends me a proper jacket", {}),
    ("trip", "me", "11-21 19:12", "I have a spare one, it's yours", {"react": [("❤️", "sinta")]}),
    ("trip", "maya", "11-28 20:15", "https://en.wikipedia.org/wiki/Mount_Bromo", {"link": ("Mount Bromo", "An active volcano in East Java, Indonesia, and part of the Tengger mountains."), "thumb": "trip"}),
    ("trip", "bayu", "11-28 20:31", "Confession: I have never been awake at 3 am on purpose", {"deleted": True}),
    ("trip", "dimas", "11-28 20:32", "That's the best thing you've said all year", {"react": [("😂", "maya"), ("😂", "sinta"), ("😂", "me")]}),
    ("trip", "maya", "11-28 20:40", "What time do we leave the homestay?", {"key": "when", "poll": {"2:30, be early": ["me", "maya", "sinta"], "3:00 is plenty": ["dimas"], "Sleep in": ["bayu"]}}),
    ("trip", "maya", "12-10 21:20", None, {"file": "Bromo itinerary.pdf", "size": 188_416, "pages": 3}),
    ("trip", "me", "12-10 21:24", "Perfect. *Bring:* headlamp, gloves, cash for the jeep", {"star": 1, "react": [("👍", "maya"), ("👍", "dimas")]}),
    ("trip", "sinta", "12-11 23:48", None, {"voice": 14}),
    ("trip", "dimas", "12-12 02:21", "Car's running. Where is Bayu", {}),
    ("trip", "bayu", "12-12 02:29", "Two minutes", {}),
    ("trip", "maya", "12-12 05:52", "Worth every minute of lost sleep", {"key": "view", "album": ["bromo", "sunrise", "mist", "ridge"], "react": [("😍", "sinta"), ("😍", "me"), ("🔥", "dimas")]}),
    ("trip", "me", "12-12 06:03", "Printing the first one for the hallway", {"quote": "view"}),
    ("trip", "bayu", "12-12 06:05", "Fine. I get it now", {"react": [("😂", "maya"), ("😂", "dimas")]}),
    ("trip", "sinta", "12-12 09:40", None, {"voice": 21}),
    ("trip", "dimas", "12-13 18:22", "Home safe. Same time next year?", {}),
    ("trip", "me", "12-13 18:24", "Already blocked the weekend 🙌", {"react": [("❤️", "maya")]}),

    ("maya", "maya", "11-18 12:40", "Found the film camera I told you about", {}),
    ("maya", "me", "11-18 12:44", "The one from your grandfather?", {}),
    ("maya", "maya", "11-18 12:45", "Yes! And it still works", {"star": 1}),
    ("maya", "maya", "12-13 17:40", "Developing the film tomorrow", {}),
    ("maya", "me", "12-13 17:41", "Can't wait to see them", {}),
    ("maya", "maya", "12-13 17:58", None, {"photo": "coffee", "caption": "Meanwhile, recovering"}),

    ("family", "mum", "12-13 11:02", "Lunch on Sunday, everyone?", {}),
    ("family", "dad", "12-13 11:20", "I'll do the grill", {}),
    ("family", "nadia", "12-13 11:21", "Bringing dessert", {"react": [("🍰", "mum")]}),
    ("dimas", "me", "12-13 08:12", "How much do I owe you for fuel?", {}),
    ("dimas", "dimas", "12-13 08:30", "Nothing. Buy me breakfast", {}),
    ("dimas", "dimas", "12-12 02:14", None, {"call": (0, 0, 2)}),
    ("dimas", "me", "12-11 20:05", None, {"call": (0, 312, 5)}),
    ("coffee", "rio", "12-12 16:10", "The new place on the corner is open", {}),
    ("coffee", "sinta", "12-12 16:32", "Next Saturday at 9?", {}),
    ("mum", "mum", "12-12 10:15", None, {"photo": "pug", "caption": "Somebody is cold this morning"}),
    ("mum", "me", "12-12 10:22", "He looks like he runs a monastery 😂", {"react": [("😂", "mum")]}),
    ("mum", "mum", "12-06 19:00", None, {"call": (1, 1260, 5)}),
    ("studio", "rio", "12-11 14:02", None, {"place": (-6.9147, 107.6098, "New studio", "Second floor, next to the bakery")}),
    ("studio", "me", "12-11 14:10", "Keys on Monday, then we paint", {}),
    ("sinta", "sinta", "12-11 09:12", "The jacket fits! Thank you", {}),
    ("sinta", "me", "12-11 09:15", "Told you", {}),
    ("piano", "piano", "12-09 16:45", "Please practise the left hand of page 2 slowly", {"star": 1}),
    ("courier", "courier", "12-08 13:20", "Your parcel is with the front desk", {}),
    ("dad", "dad", "12-07 07:50", "Check the tyre pressure before you go", {}),
    ("dad", "me", "12-07 08:05", "Done yesterday 👍", {}),
    ("bayu", "bayu", "12-05 22:10", "Do I really need gloves", {}),
    ("bayu", "me", "12-05 22:12", "Yes, Bayu", {"edited": True}),
    ("rio", "rio", "10-02 15:00", "Shelves are ready to pick up", {}),
    ("nadia", "nadia", "09-14 18:30", "Happy birthday!! 🎉", {}),
]


def _time(value: str) -> int:
    return int(datetime.strptime(f"2026-{value}", "%Y-%m-%d %H:%M").timestamp() * 1000)


def _voice(path: Path, seconds: int) -> None:
    """A soft hum, so voice messages have something to play."""

    rate = 8000
    with wave.open(str(path), "wb") as sound:
        sound.setparams((1, 1, rate, 0, "NONE", None))
        sound.writeframes(bytes(int(128 + 22 * math.sin(i * 0.17) * math.sin(i * math.pi / rate) ** 2) for i in range(rate * seconds)))


def _write(source: Path, chats: list, messages: list, until: str | None = None, me: str = NUMBERS["me"]) -> None:
    """Write one backup. With `until`, it is an earlier one: later messages are missing and nothing is deleted yet."""

    images, voices, documents = (source / "Media" / f"WhatsApp {name}" for name in ("Images", "Voice Notes", "Documents"))
    for folder in (images, voices, documents):
        folder.mkdir(parents=True)
    db, add = new_database(source)
    people = {who: row for row, who in enumerate(PEOPLE, 1)}
    phones = NUMBERS | {"me": me}
    add("jid", *((row, phones[who], "s.whatsapp.net", f"{phones[who]}@s.whatsapp.net") for who, row in people.items()))
    numbers = {}
    for row, (chat, name, members, options) in enumerate(chats, 1):
        numbers[chat], jid = row, people.get(chat, 100 + row)
        if name:
            add("jid", (jid, f"1203{row:04}", "g.us", f"1203{row:04}@g.us"))
            add("group_participant_user", *((jid, people[who], 2 if who == members[0] else 0) for who in members))
        if options.get("favorite"):
            add("favorite", (jid,))
        created = min(_time(message[2]) for message in messages if message[0] == chat)
        add("chat", (row, jid, name, created, options.get("archived", 0), 0))

    row = extra = 1000
    keys = {}

    def photo(message: int, name: str) -> None:
        image = (HERE / "photos" / f"{name}.jpg").read_bytes()
        (images / f"{name}.jpg").write_bytes(image)
        add("message_media", (message, f"Media/WhatsApp Images/{name}.jpg", "image/jpeg", None, len(image), 960, 640, None, None, None, None))

    for chat, sender, at, text, options in sorted(messages, key=lambda message: _time(message[2])):
        row += 10
        if until and _time(at) > _time(until):
            break
        mine, who, group = int(sender == "me"), people[sender], chat not in people
        shapes = {"photo": IMAGE, "voice": AUDIO, "file": DOCUMENT, "album": ALBUM, "poll": POLL, "place": LOCATION, "call": CALL}
        kind = options.get("kind", next((shapes[key] for key in shapes if key in options), TEXT))
        gone = options.get("deleted") and not until
        if gone:
            kind, text = DELETED, None
        key = f"{chat}-{row}"
        keys[options.get("key")] = key, mine, who, kind, text, options
        add("message", (row, numbers[chat], mine, key, who if group else None, 13 if mine else 0, _time(at), kind, text or options.get("caption"), options.get("star", 0), row))
        if chat in AVATARS:
            add("message_system_photo_change", (row, (HERE / "avatars" / f"{chat}.jpg").read_bytes()))
        if "action" in options:
            add("message_system", (row, options["action"]))
            add("message_system_chat_participant", *((row, people[target]) for target in options.get("targets", [])))
        if "link" in options:
            add("message_text", (row, text, *options["link"]))
        if "thumb" in options:
            add("message_thumbnail", (row, (HERE / "avatars" / f"{options['thumb']}.jpg").read_bytes()))
        if "photo" in options:
            photo(row, options["photo"])
        if "album" in options:
            add("message_album", (row, len(options["album"]), 0))
            for index, name in enumerate(options["album"], 1):
                add("message", (row + index, numbers[chat], mine, f"{key}-{index}", who, 0, _time(at), IMAGE, None, 0, row + index))
                add("message_association", (row + index, row, 2))
                photo(row + index, name)
        if "voice" in options:
            path = voices / f"{key}.wav"
            _voice(path, options["voice"])
            add("message_media", (row, f"Media/WhatsApp Voice Notes/{path.name}", "audio/wav", None, path.stat().st_size, None, None, options["voice"], None, None, None))
            add("audio_data", (row, bytes(int(12 + 80 * abs(math.sin(i * 0.9 + row) * math.sin(i * 0.23 + 0.4))) for i in range(64))))
        if "file" in options:
            (documents / options["file"]).write_bytes(PDF)
            add("message_media", (row, f"Media/WhatsApp Documents/{options['file']}", "application/pdf", options["file"], options["size"], None, None, None, None, None, options["pages"]))
        if "place" in options:
            add("message_location", (row, *options["place"]))
        if "call" in options:
            add("message_call_log", (row, row))
            add("call_log", (row, people[chat], mine, _time(at), *options["call"], None))
        if "edited" in options:
            add("message_edit_info", (row,))
        if "quote" in options:
            quoted, *author, _, words, about = keys[options["quote"]]
            first = about["album"][0]
            add("message_quoted", (row, f"{quoted}-1", *author, IMAGE, words))
            add("message_quoted_media", (row, (HERE / "photos" / f"{first}.jpg").read_bytes(), None))
        for index, (option, voters) in enumerate(options.get("poll", {}).items(), 1):
            add("message_poll_option", (row + index, row, option))
            for voter in voters:
                extra += 1
                add("message_add_on", (extra, row, 67, int(voter == "me"), people[voter], extra))
                add("message_add_on_poll_vote_selected_option", (extra, row + index))
        for emoji, by in [] if gone else options.get("react", []):
            extra += 1
            add("message_add_on", (extra, row, 56, int(by == "me"), people[by], extra))
            add("message_add_on_reaction", (extra, emoji))
    db.commit()
    db.close()


def create(content: Path) -> list[Path]:
    """Write the demo accounts into an empty content folder and return their folders."""

    cards = "".join(f"BEGIN:VCARD\nFN:{name}\nTEL;waid={NUMBERS[who]}:+{NUMBERS[who]}\nEND:VCARD\n" for who, name in PEOPLE.items() if name)
    personal, work = content / "personal", content / "work"
    for account in (personal, work):
        (account / "contacts").mkdir(parents=True)
        (account / "contacts" / "contacts.vcf").write_text(cards)
    _write(personal / "2026-12-13" / "WhatsApp", CHATS, MESSAGES)
    _write(personal / "2026-11-30" / "WhatsApp", CHATS, MESSAGES, until=OLDER)
    office = [chat for chat in CHATS if chat[0] in {"studio", "rio"}]
    _write(work / "2026-12-13" / "WhatsApp", office, [message for message in MESSAGES if message[0] in {"studio", "rio"}], me="12025550150")
    return [personal, work]
