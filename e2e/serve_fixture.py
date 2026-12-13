"""Serve the made-up backup for browser tests."""

import sys
import tempfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from engine.importer import build
from engine.server import make_server
from tests import fixture

with tempfile.TemporaryDirectory() as temporary:
    content = Path(temporary)
    fixture.create(content / "main")
    fixture.create_older(content / "main")
    fixture.create_older(content / "second")
    build(content / "main")
    build(content / "second")
    make_server(port=8767, content_root=content).serve_forever()
