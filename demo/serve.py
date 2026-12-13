"""Try the viewer with made-up chats: python3 demo/serve.py"""

import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from demo.backup import create
from engine.importer import build
from engine.server import make_server

PORT = 8766

with tempfile.TemporaryDirectory() as temporary:
    for account in create(Path(temporary)):
        build(account)
    server = make_server(port=PORT, content_root=Path(temporary))
    print(f"Demo at http://127.0.0.1:{PORT} (Ctrl+C to stop)", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
