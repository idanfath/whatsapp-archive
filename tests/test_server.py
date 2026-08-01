import json
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from engine.indexer import build_index
from engine.search import SEARCH_INDEX_NAME
from engine.server import make_server


class ServerTests(unittest.TestCase):
    def test_static_content_range_and_chat_api(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            web = root / "web"
            content = root / "content"
            web.mkdir()
            content.mkdir()
            source = content / "Fixture Source"
            media = source / "WhatsApp" / "Media" / "WhatsApp Images"
            media.mkdir(parents=True)
            (media / "photo.jpg").write_bytes(b"fixture-photo")
            (web / "index.html").write_text("<!doctype html><title>fixture</title>")
            chat_file = source / "chat.json"
            payload = {"123@s.whatsapp.net": {"name": None, "messages": {"1": {
                "from_me": False, "timestamp": 1, "time": "00:00", "media": False,
                "key_id": "key", "meta": False, "data": "Hello", "sender": None,
                "safe": True, "mime": None, "message_type": 0, "received_timestamp": None,
                "read_timestamp": None, "reply": None, "quoted_data": None, "caption": None,
                "thumb": None, "sticker": False, "reactions": {},
            }, "2": {
                "from_me": False, "timestamp": 2, "time": "00:01", "media": True,
                "key_id": "image", "meta": False, "data": "WhatsApp/Media/WhatsApp Images/photo.jpg", "sender": None,
                "safe": True, "mime": "image/jpeg", "message_type": 1, "received_timestamp": None,
                "read_timestamp": None, "reply": None, "quoted_data": None, "caption": None,
                "thumb": None, "sticker": False, "reactions": {},
            }}}}
            chat_file.write_text(json.dumps(payload))
            build_index(content)

            server = make_server("127.0.0.1", 0, web, content)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            base = f"http://127.0.0.1:{server.server_port}"
            try:
                self.assertIn(b"fixture", urlopen(base + "/").read())
                response = urlopen(Request(base + "/content/Fixture%20Source/WhatsApp/Media/WhatsApp%20Images/photo.jpg", headers={"Range": "bytes=0-9"}))
                self.assertEqual(response.status, 206)
                self.assertEqual(len(response.read()), 10)
                api = json.loads(urlopen(base + "/api/chat?source=Fixture%20Source&jid=123%40s.whatsapp.net").read())
                self.assertEqual(api["messages"][0]["text"], "Hello")
                self.assertEqual(api["messages"][1]["attachment"]["url"], "Fixture Source/WhatsApp/Media/WhatsApp Images/photo.jpg")
                self.assertTrue(api["messages"][1]["attachment"]["exists"])
                search = json.loads(urlopen(base + "/api/search?source=Fixture%20Source&q=hello&limit=1&offset=0").read())
                self.assertEqual(search["results"][0]["preview"], "Hello")
                self.assertEqual(search["results"][0]["jid"], "123@s.whatsapp.net")
                self.assertIsNone(search["next_offset"])
                with self.assertRaises(HTTPError) as blocked:
                    urlopen(base + f"/content/{SEARCH_INDEX_NAME}")
                self.assertEqual(blocked.exception.code, 404)
                with self.assertRaises(HTTPError) as invalid:
                    urlopen(base + "/api/search?source=Fixture%20Source&q=he")
                self.assertEqual(invalid.exception.code, 400)
                (content / SEARCH_INDEX_NAME).unlink()
                with self.assertRaises(HTTPError) as unavailable:
                    urlopen(base + "/api/search?source=Fixture%20Source&q=hello")
                self.assertEqual(unavailable.exception.code, 503)
            finally:
                server.shutdown()
                server.server_close()
                thread.join(timeout=2)


if __name__ == "__main__":
    unittest.main()
