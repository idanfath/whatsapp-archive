"""Phone numbers and vCards."""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Iterator

# Numbers saved in local form ("0812…") need a country code to match WhatsApp IDs.
COUNTRY_CODE = os.environ.get("WHATSAPP_COUNTRY_CODE", "62")

_CARD = re.compile(r"BEGIN:VCARD(.*?)END:VCARD", re.IGNORECASE | re.DOTALL)
_PROPERTY = re.compile(r"^(?:[\w-]+\.)?(FN|N|TEL)((?:;[^:]*)?):(.*)$", re.IGNORECASE)


def normalize_phone(value: str) -> str:
    """Return the digits WhatsApp uses as an ID, or an empty string."""

    digits = re.sub(r"\D", "", value)
    if not value.strip().startswith("+"):
        if digits.startswith("00"):
            return digits[2:]
        if digits.startswith("0"):
            return COUNTRY_CODE + digits[1:]
    return digits


def _unescape(value: str) -> str:
    return re.sub(r"\\([,;\\])", r"\1", re.sub(r"\\n", " ", value, flags=re.IGNORECASE)).strip()


def parse_vcards(text: str) -> Iterator[dict]:
    """Yield {"name", "phones": [{"id", "label"}]} for every card in the text."""

    text = re.sub(r"\r\n?", "\n", text)
    text = re.sub(r"\n[ \t]", "", text)
    for card in _CARD.findall(text):
        formatted = structured = ""
        phones: list[dict] = []
        for line in card.splitlines():
            match = _PROPERTY.match(line.strip())
            if not match:
                continue
            name, params, value = match[1].upper(), match[2], match[3]
            if name == "FN":
                formatted = _unescape(value)
            elif name == "N":
                parts = (value.split(";") + [""] * 3)[:3]
                structured = _unescape(" ".join(p for p in (parts[1], parts[2], parts[0]) if p))
            else:
                waid = re.search(r"waid=(\d+)", params, re.IGNORECASE)
                identifier = waid[1] if waid else normalize_phone(value)
                if identifier:
                    phones.append({"id": identifier, "label": value.strip()})
        if formatted or structured:
            yield {"name": formatted or structured, "phones": phones}


def load_contacts(root: Path) -> dict[str, str]:
    """Read every .vcf file below root into {whatsapp id: name}."""

    names: dict[str, str] = {}
    for path in sorted(root.glob("*.vcf")) if root.is_dir() else []:
        for card in parse_vcards(path.read_text(encoding="utf-8", errors="replace")):
            for phone in card["phones"]:
                names.setdefault(phone["id"], card["name"])
    return names
