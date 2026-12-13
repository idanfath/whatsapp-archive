<div align="center">

<img src="web/assets/icon.svg" width="72" alt="">

# WhatsApp archive

Browse your WhatsApp Android backups in the browser.<br>
It looks and works like WhatsApp Web, and everything stays on your computer.

![Python 3.11+](https://img.shields.io/badge/Python-3.11+-1daa61?logo=python&logoColor=white)
![No frontend build](https://img.shields.io/badge/frontend-no_build_step-1daa61?logo=javascript&logoColor=white)
![Runs offline](https://img.shields.io/badge/runs-offline-1daa61?logo=sqlite&logoColor=white)

[Try the demo](#try-the-demo) · [Use your own backup](#use-your-own-backup) · [How it works](#how-it-works)

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/chat-dark.webp">
  <img src="docs/chat-light.webp" alt="A group chat with a photo album, replies, reactions and a voice message" width="100%">
</picture>

<p align="center"><sub>Every person, number and chat in these screenshots is made up.</sub></p>

## What you get

- **Your chats as you remember them.** Albums, voice messages, polls, replies, reactions, edits, calls, documents, locations and link previews.
- **Search across everything**, or inside one chat, and jump to any date.
- **Several backups in one timeline.** Messages you cleared, or that were deleted for everyone later, come back from older backups.
- **Several accounts**, kept apart and switched in Settings.
- **Light and dark themes**, on desktop and phone-sized screens.

<table>
<tr>
<td width="50%" valign="top">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/search-dark.webp">
  <img src="docs/search-light.webp" alt="Search results for the word bromo next to an open chat" width="100%">
</picture>

**Search** finds chats, messages, file names and poll options.

</td>
<td width="50%" valign="top">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/info-dark.webp">
  <img src="docs/info-light.webp" alt="Group info panel with shared media, documents, links and members" width="100%">
</picture>

**Chat info** gathers shared media, documents, links and members.

</td>
</tr>
<tr>
<td width="50%" valign="top">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/recovered-dark.webp">
  <img src="docs/recovered-light.webp" alt="A message marked Deleted later, with both backups listed in Settings" width="100%">
</picture>

**Older backups** fill the gaps. Bayu's message was deleted later, but the November backup still had it.

</td>
<td width="50%" valign="top" align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/phone-dark.webp">
  <img src="docs/phone-light.webp" alt="The chat list and a chat on a phone-sized screen" width="78%">
</picture>

**Small screens** show the list and the chat separately.

</td>
</tr>
</table>

## Try the demo

No backup needed. This opens the made-up chats from the screenshots, using only Python's standard library:

```bash
python3 demo/serve.py         # http://127.0.0.1:8766
```

## Use your own backup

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

### What a backup should look like

Copy the whole `WhatsApp` folder from the phone, usually at `Android/media/com.whatsapp/WhatsApp`, and add `key.txt`:

```text
WhatsApp/
  key.txt                          the 64-digit key, added by you
  Databases/msgstore.db.crypt15    the messages, required
  Media/                           photos, voice messages, documents
```

- **Use an end-to-end encrypted backup with a 64-digit key.** Turn it on in WhatsApp under Settings > Chats > Chat backup, and choose the key instead of a password or passkey. Then back up before copying the folder.
- **The file name matters.** Only `msgstore.db.crypt15`, or an already decrypted `msgstore.db`, is read. Dated copies such as `msgstore-2026-03-12.1.db.crypt15` and older formats such as `.crypt14` are not.
- **Media is optional.** Files that were never downloaded, or are gone from the phone, show as a small preview or as missing.

Inside, `msgstore.db` is WhatsApp's own SQLite database. The importer reads about 40 of its tables, such as `message`, `chat`, `jid` and `message_media`. The full list is at the top of [`engine/backups.py`](engine/backups.py).

> [!WARNING]
> WhatsApp doesn't document this format and can change it at any time. It was last checked with a backup from March 2026. If a table or column is missing, the importer leaves that data out without a warning, so compare a few chats with your phone after importing. Keep the original backup and key, so you can import again after a fix.

### Shortcuts

| Key | Action |
| --- | --- |
| <kbd>/</kbd> or <kbd>Ctrl</kbd> <kbd>K</kbd> | Search everything |
| <kbd>Ctrl</kbd> <kbd>F</kbd> | Search the open chat |
| <kbd>Esc</kbd> | Close |

## How it works

```mermaid
flowchart LR
  A["Encrypted backups<br>msgstore.db.crypt15"] -->|importer.py| B[("archive.sqlite3<br>one per account")]
  C["Contacts<br>.vcf"] -->|importer.py| B
  B -->|server.py| D["Viewer<br>127.0.0.1 only"]
```

- `engine/importer.py` decrypts each `msgstore.db.crypt15` in memory and writes `content/<account>/archive.sqlite3`. Backups are only read, never changed.
- `engine/backups.py` combines an account's backups. Messages are matched by WhatsApp's own message ID, and the newest backup wins. Messages that are gone from newer backups stay, and ones deleted for everyone later are shown from the older backup, marked "Deleted later". Files come from any backup that has them, so keep the older folders.
- `engine/server.py` serves that file read-only, a page of messages at a time. It only answers requests addressed to this computer, and only sends files that belong to a message.
- `web/` is plain JavaScript and CSS with no build step.

> [!IMPORTANT]
> Each `archive.sqlite3` holds your messages unencrypted. Git ignores it and only your user can read it.

Names starting with `~` come from contact cards shared in chats, not from your contacts. System messages the importer can't identify are left out.

## Tests

Both suites use a small made-up backup.

```bash
python3 -m unittest discover -s tests
npm install && npx playwright install chromium && npx playwright test   # or PW_CHANNEL=chrome to use installed Chrome
```

To retake the screenshots, start the demo and run `node demo/screenshots.js`.

## Credits

Demo photos are from [Unsplash](https://unsplash.com/license) through [Lorem Picsum](https://picsum.photos). This is a personal project and is not affiliated with WhatsApp or Meta.
