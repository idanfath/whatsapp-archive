import json
import shutil
import stat
import tempfile
import unittest
from pathlib import Path

from engine.indexer import build_index
from engine.search import SEARCH_INDEX_NAME, search_messages


FIXTURE = Path(__file__).parent / "fixtures" / "source"


class IndexerTests(unittest.TestCase):
    def test_index_uses_outer_jid_and_excludes_special_files(self):
        with tempfile.TemporaryDirectory() as temporary:
            content = Path(temporary) / "content"
            shutil.copytree(FIXTURE, content / "Fixture Source")
            index = build_index(content)

            self.assertEqual(index["version"], 1)
            self.assertEqual(len(index["sources"]), 1)
            source = index["sources"][0]
            self.assertEqual(source["chat_count"], 2)
            self.assertTrue(source["has_calls"])
            self.assertTrue(source["has_status"])
            chats = {chat["jid"]: chat for chat in source["chats"]}
            self.assertEqual(chats["999@g.us"]["name"], "Redacted Group")
            self.assertEqual(chats["123@s.whatsapp.net"]["name"], "Alice Redacted")
            self.assertEqual(chats["123@s.whatsapp.net"]["first_timestamp"], 1.0)
            self.assertEqual(chats["123@s.whatsapp.net"]["last_timestamp"], 3.0)
            self.assertNotIn("status@broadcast", chats)
            self.assertNotIn("000000000000000", chats)
            self.assertEqual(source["calls"]["message_count"], 1)

            written = json.loads((content / "archive_index.json").read_text())
            self.assertEqual(written, index)

            search_path = content / SEARCH_INDEX_NAME
            self.assertTrue(search_path.is_file())
            self.assertEqual(stat.S_IMODE(search_path.stat().st_mode), 0o600)
            first_page = search_messages(search_path, "Fixture Source", "ing", limit=1)
            self.assertEqual(first_page["results"][0]["preview"], "Incoming")
            self.assertEqual(first_page["next_offset"], 1)
            second_page = search_messages(search_path, "Fixture Source", "ing", limit=1, offset=1)
            self.assertEqual(second_page["results"][0]["preview"], "Outgoing")
            self.assertIsNone(second_page["next_offset"])
            self.assertEqual(search_messages(search_path, "Fixture Source", "status")["results"], [])


if __name__ == "__main__":
    unittest.main()
