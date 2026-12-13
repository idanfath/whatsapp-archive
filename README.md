# WhatsApp archive

Browse a WhatsApp Android backup in your browser, looking and working like WhatsApp Web. Everything stays on this computer.

## Use it

1. Give each account a folder in `content/`, and put each backup's `WhatsApp` folder in its own folder there, with the 64-digit backup key in `WhatsApp/key.txt`.
2. Optional: put exported contacts (`.vcf`) in the account's `contacts/` folder so people show up by name.
3. Import, then start:

```text
content/
  me/                        one account
    contacts/contacts.vcf
    2026-03-12/WhatsApp/     backups in the same account are combined
    2026-12-13/WhatsApp/
  work/                      another account, kept apart
    2026-12-01/WhatsApp/
```

```bash
uv run engine/importer.py     # all accounts, or name some: engine/importer.py me
python3 engine/server.py      # http://127.0.0.1:8765
```

Import again after adding a backup or changing contacts. It takes about 20 seconds per backup. Switch accounts in Settings.

Without uv: `pip install -r requirements.txt`, then `python3 engine/importer.py`.

Numbers saved without a country code are read as Indonesian. Set `WHATSAPP_COUNTRY_CODE` to change that.

Shortcuts: `/` or `Ctrl+K` searches everything, `Ctrl+F` searches the open chat, `Esc` closes.

## How it works

- `engine/importer.py` decrypts each `msgstore.db.crypt15` in memory and writes `content/<account>/archive.sqlite3`. Backups are only read, never changed.
- `engine/backups.py` combines an account's backups. Messages are matched by WhatsApp's own message ID, and the newest backup wins. Messages that are gone from newer backups stay, and ones deleted for everyone later are shown from the older backup, marked "Deleted later". Files come from any backup that has them, so keep the older folders.
- `engine/server.py` serves that file read-only, a page of messages at a time. It only answers requests addressed to this computer, and only sends files that belong to a message.
- `web/` is plain JavaScript and CSS with no build step.

Each `archive.sqlite3` holds your messages unencrypted. Git ignores it and only your user can read it.

Names starting with `~` come from contact cards shared in chats, not from your contacts. System messages the importer can't identify are left out.

## Tests

Both suites use a small made-up backup.

```bash
python3 -m unittest discover -s tests
npm install && npx playwright install chromium && npx playwright test   # or PW_CHANNEL=chrome to use installed Chrome
```
