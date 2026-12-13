# WhatsApp archive

Browse a WhatsApp Android backup in your browser, looking and working like WhatsApp Web. Everything stays on this computer.

## Use it

1. Put the phone's `WhatsApp` folder in `content/<any name>/WhatsApp`, with the 64-digit backup key in `WhatsApp/key.txt`.
2. Optional: put exported contacts (`.vcf`) in `content/contacts/` so people show up by name.
3. Import, then start:

```bash
uv run engine/importer.py     # about 20 seconds; run again after changing the backup or contacts
python3 engine/server.py      # http://127.0.0.1:8765
```

Without uv: `pip install -r requirements.txt`, then `python3 engine/importer.py`.

Numbers saved without a country code are read as Indonesian. Set `WHATSAPP_COUNTRY_CODE` to change that.

Shortcuts: `/` or `Ctrl+K` searches everything, `Ctrl+F` searches the open chat, `Esc` closes.

## How it works

- `engine/importer.py` decrypts `msgstore.db.crypt15` in memory and writes `content/archive.sqlite3`. The backup itself is never changed. With several backups it uses the newest; `--source` picks another.
- `engine/server.py` serves that file read-only, a page of messages at a time. It only answers requests addressed to this computer, and only sends files that belong to a message.
- `web/` is plain JavaScript and CSS with no build step.

`content/archive.sqlite3` holds your messages unencrypted. Git ignores it and only your user can read it.

Names starting with `~` come from contact cards shared in chats, not from your contacts. System messages the importer can't identify are left out.

## Tests

Both suites use a small made-up backup.

```bash
python3 -m unittest discover -s tests
npm install && npx playwright install chromium && npx playwright test
```
