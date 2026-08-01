# WhatsApp Archive Viewer

A small local viewer for the exported WhatsApp archive. The original export remains under `content/` and is never rewritten.

## Run

From the project root:

```bash
python3 engine/indexer.py
python3 engine/server.py
```

Open <http://127.0.0.1:8765/>. The indexer can be rerun after adding or replacing an archive source.

Useful options:

```bash
python3 engine/indexer.py --content-root path/to/content
python3 engine/server.py --host 127.0.0.1 --port 8765
```

`WHATSAPP_CONTENT_ROOT` may provide a different content directory. The default is `content/` beside `engine/` and `web/`.

## Behavior

- The browser initially loads only `content/archive_index.json`.
- Selecting a chat loads and normalizes only that chat JSON through the local server.
- The newest 300 messages render first; older messages are prepended while scrolling upward.
- Group identity comes from the JSON outer JID and the inner chat name, never from a group filename.
- Attachments remain rooted in the original archive. Missing media is shown as unavailable.
- Calls have a separate view. Status broadcast data stays excluded from the chat list.
- Unknown message types remain visible as neutral unsupported events with raw type/data retained in the API response.

## Tests

```bash
python3 -m unittest discover -s tests -v
```

The tests use small redacted fixtures and cover indexing, outer-JID identity, contact fallback, message normalization, replies, reactions, attachments, calls, static serving, and media Range responses.

The reproducible browser regression suite uses a generated redacted fixture archive and requires Node.js 20+:

```bash
npm install
npx playwright install chromium
npx playwright test
```

It covers chat loading, cached Calls → Chats navigation, source switching, selected-chat search, older-message prepending, date-divider deduplication, stale responses, attachment rendering, and browser errors.

## Structure

```text
engine/       indexer, normalization boundary, configuration, local server
web/          static HTML, JavaScript, and CSS
content/      original archive sources plus generated archive_index.json
tests/        redacted fixtures and regression tests
e2e/          generated-fixture Playwright regression test
llm/          archive format report and implementation journal
legacy/       preserved generated viewer artifacts from the previous design
```

`batch_decrypt.py` remains separate because it prepares encrypted backups and is not part of viewer operation.
