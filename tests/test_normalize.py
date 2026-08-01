import tempfile
import unittest
from pathlib import Path

from engine.normalize import (
    MISSING_MEDIA,
    build_contact_index,
    contact_name,
    normalize_calls_payload,
    normalize_chat_payload,
)


def message(**overrides):
    value = {
        "from_me": False,
        "timestamp": 1,
        "time": "00:00",
        "media": False,
        "key_id": "key",
        "meta": False,
        "data": "text",
        "sender": "555",
        "safe": True,
        "mime": None,
        "message_type": 0,
        "received_timestamp": None,
        "read_timestamp": None,
        "reply": None,
        "quoted_data": None,
        "caption": None,
        "thumb": None,
        "sticker": False,
        "reactions": {},
    }
    value.update(overrides)
    return value


class NormalizeTests(unittest.TestCase):
    def test_sorting_sender_reply_attachment_deleted_and_unknown(self):
        payload = {
            "999@g.us": {
                "name": "Redacted Group",
                "messages": {
                    "a": message(timestamp=3, key_id="later", data="Later", sender="555"),
                    "b": message(timestamp=1, key_id="first", data="First", sender="555", reactions={"555": "👍"}),
                    "c": message(timestamp=2, key_id="image", data=MISSING_MEDIA, media=True, mime="image/jpeg", message_type=1, reply="first", quoted_data="First"),
                    "d": message(timestamp=4, key_id="deleted", data="Message deleted", message_type=15),
                    "e": message(timestamp=5, key_id="unknown", data=None, message_type=103),
                },
            }
        }
        contacts = {"555": {"name": "Bob Redacted", "file": "WhatsApp/vCards/bob.vcf"}}
        normalized = normalize_chat_payload(payload, "fixture", "999@g.us", contacts)
        messages = normalized["messages"]

        self.assertEqual([item["key_id"] for item in messages], ["first", "image", "later", "deleted", "unknown"])
        self.assertEqual(messages[0]["sender_name"], "Bob Redacted")
        self.assertEqual(messages[0]["reactions"][0]["emoji"], "👍")
        self.assertEqual(messages[1]["kind"], "image")
        self.assertEqual(messages[1]["attachment"]["missing"], True)
        self.assertEqual(messages[1]["quote"]["target_id"], messages[0]["id"])
        self.assertEqual(messages[3]["kind"], "deleted")
        self.assertEqual(messages[4]["kind"], "unknown")
        self.assertEqual(messages[4]["raw_type"], 103)

    def test_vcard_and_media_paths_are_normalized(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            media = root / "WhatsApp" / "Media" / "WhatsApp Images"
            media.mkdir(parents=True)
            (media / "photo.jpg").write_bytes(b"photo")
            payload = {"123@s.whatsapp.net": {"name": None, "messages": {
                "1": message(sender=None, media=True, data="WhatsApp/Media/WhatsApp Images/photo.jpg", mime="image/jpeg", message_type=1),
                "2": message(sender=None, media=False, data='This media include the following vCard file(s):<br><a href="WhatsApp/vCards/alice.vcf">Alice</a>', mime="text/x-vcard", message_type=4),
            }}}
            normalized = normalize_chat_payload(payload, "fixture", "123@s.whatsapp.net", content_root=root)
            self.assertEqual(normalized["messages"][0]["attachment"]["exists"], True)
            self.assertEqual(normalized["messages"][1]["kind"], "contact")
            self.assertEqual(normalized["messages"][1]["attachment"]["path"], "WhatsApp/vCards/alice.vcf")

    def test_nested_source_prefixes_media_thumbnails_and_vcards(self):
        with tempfile.TemporaryDirectory() as temporary:
            content = Path(temporary) / "content"
            source = content / "Fixture Source"
            media = source / "WhatsApp" / "Media" / "WhatsApp Images"
            thumbnails = source / "WhatsApp" / "thumbnails"
            vcards = source / "WhatsApp" / "vCards"
            media.mkdir(parents=True)
            thumbnails.mkdir(parents=True)
            vcards.mkdir(parents=True)
            (media / "photo.jpg").write_bytes(b"photo")
            (thumbnails / "photo.jpg").write_bytes(b"thumb")
            (vcards / "alice.vcf").write_text("BEGIN:VCARD\nFN:Alice\nEND:VCARD\n")
            payload = {"999@g.us": {"name": "Group", "messages": {
                "1": message(sender="555", media=True, data="WhatsApp/Media/WhatsApp Images/photo.jpg", mime="image/jpeg", message_type=1, thumb="WhatsApp/thumbnails/photo.jpg"),
                "2": message(sender="555", media=False, data='Contact <a href="WhatsApp/vCards/alice.vcf">Alice</a>', mime="text/x-vcard", message_type=4),
            }}}
            normalized = normalize_chat_payload(
                payload,
                "Fixture Source",
                "999@g.us",
                content_root=content,
                source_path="Fixture Source",
            )
            image = normalized["messages"][0]["attachment"]
            card = normalized["messages"][1]["attachment"]
            self.assertTrue(image["exists"])
            self.assertEqual(image["url"], "Fixture Source/WhatsApp/Media/WhatsApp Images/photo.jpg")
            self.assertEqual(image["thumbnail_url"], "Fixture Source/WhatsApp/thumbnails/photo.jpg")
            self.assertEqual(card["url"], "Fixture Source/WhatsApp/vCards/alice.vcf")
            self.assertTrue(card["exists"])

    def test_duplicate_contacts_keep_primary_and_aliases(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            vcard_root = root / "WhatsApp" / "vCards"
            vcard_root.mkdir(parents=True)
            (vcard_root / "a.vcf").write_text("BEGIN:VCARD\nFN:Alice Primary\nTEL;waid=123:+123\nEND:VCARD\n")
            (vcard_root / "b.vcf").write_text("BEGIN:VCARD\nFN:Alice Alias\nTEL;waid=123:+123\nEND:VCARD\n")
            contacts = build_contact_index(vcard_root)
            self.assertEqual(contacts["123"]["primary"]["name"], "Alice Primary")
            self.assertEqual(contacts["123"]["aliases"][0]["name"], "Alice Alias")
            self.assertEqual(contact_name(contacts, "123"), "Alice Primary")

    def test_partial_vcards_keep_available_cards_visible(self):
        with tempfile.TemporaryDirectory() as temporary:
            content = Path(temporary) / "content"
            source = content / "Fixture Source"
            vcard_root = source / "WhatsApp" / "vCards"
            vcard_root.mkdir(parents=True)
            (vcard_root / "available.vcf").write_text("BEGIN:VCARD\nFN:Available\nEND:VCARD\n")
            payload = {"123@s.whatsapp.net": {"name": None, "messages": {
                "1": message(
                    sender=None,
                    data='Cards <a href="WhatsApp/vCards/available.vcf">Available</a><a href="WhatsApp/vCards/missing.vcf">Missing</a>',
                    mime="text/x-vcard",
                    message_type=4,
                ),
            }}}
            normalized = normalize_chat_payload(
                payload,
                "Fixture Source",
                "123@s.whatsapp.net",
                content_root=content,
                source_path="Fixture Source",
            )
            attachment = normalized["messages"][0]["attachment"]
            self.assertEqual([card["exists"] for card in attachment["cards"]], [True, False])
            self.assertFalse(attachment["missing"])

    def test_basic_exporter_html_is_safe_plain_text(self):
        payload = {"123@s.whatsapp.net": {"name": None, "messages": {
            "1": message(sender=None, data="one<br>two <b>three</b>"),
        }}}
        normalized = normalize_chat_payload(payload, "fixture", "123@s.whatsapp.net")
        self.assertEqual(normalized["messages"][0]["text"], "one\ntwo three")

    def test_calls_are_separate_and_classified(self):
        payload = {"000000000000000": {"messages": {"1": message(
            from_me=True,
            sender="123",
            data="Outgoing video call to 123",
            message_type=None,
            meta=True,
        )}}}
        calls = normalize_calls_payload(payload, "fixture", {"123": {"name": "Alice"}})
        self.assertEqual(len(calls), 1)
        self.assertEqual(calls[0]["kind"], "video")
        self.assertEqual(calls[0]["participant_name"], "Alice")
        self.assertEqual(calls[0]["direction"], "outgoing")


if __name__ == "__main__":
    unittest.main()
