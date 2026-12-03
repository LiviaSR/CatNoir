"""
Detect catalogue changes and append dated lines to catalog_updates.json.

Used by convertion_to_json.py (generate / patch) and --changelog for hand-edited JSON.
"""
from __future__ import annotations

import json
import math
import re
from datetime import date
from pathlib import Path
from typing import Any

JSON_FILE = Path(__file__).parent / "BH_Catalog.json"
UPDATES_FILE = Path(__file__).parent / "catalog_updates.json"
SNAPSHOT_FILE = Path(__file__).parent / "BH_Catalog.snapshot.json"

FIELD_KEYS = (
    "P_orb",
    "K_cp",
    "e",
    "orb_angle",
    "q",
    "m_literat",
    "m_bh",
)

# Short labels used in auto-generated update lines
FIELD_UPDATE_LABELS = {
    "P_orb": "P_b",
    "K_cp": "K_cp",
    "e": "eccentricity",
    "orb_angle": "inclination",
    "q": "mass ratio q",
    "m_literat": "M_lit",
    "m_bh": "Mass",
}

# Collapse many add/remove lines into one summary (keeps Updates readable).
BULK_THRESHOLD = 5

# "P_b updated for system Cyg X-1" → system name
_UPDATE_SYSTEM_RE = re.compile(r"^.+ updated for system (.+)$")


def format_date(d: date | None = None) -> str:
    """Date string for the updates page (day only, DD/MM/YYYY)."""
    return (d or date.today()).strftime("%d/%m/%Y")


def load_updates() -> list[dict[str, str]]:
    if not UPDATES_FILE.exists():
        return []
    try:
        with open(UPDATES_FILE, encoding="utf-8") as f:
            data = json.load(f)
    except (json.JSONDecodeError, OSError, TypeError):
        return []
    if not isinstance(data, list):
        return []
    out = []
    for item in data:
        if isinstance(item, dict) and item.get("date") and item.get("message"):
            entry = {
                "date": str(item["date"]).strip(),
                "message": str(item["message"]).strip(),
            }
            if item.get("version"):
                entry["version"] = str(item["version"]).strip()
            if item.get("link_text"):
                entry["link_text"] = str(item["link_text"]).strip()
            if item.get("url"):
                entry["url"] = str(item["url"]).strip()
            out.append(entry)
    return out


def save_updates(entries: list[dict[str, str]]) -> None:
    with open(UPDATES_FILE, "w", encoding="utf-8") as f:
        json.dump(entries, f, indent=4, ensure_ascii=False)
        f.write("\n")


def load_snapshot() -> list[dict[str, Any]] | None:
    if not SNAPSHOT_FILE.exists():
        return None
    try:
        with open(SNAPSHOT_FILE, encoding="utf-8") as f:
            data = json.load(f)
    except (json.JSONDecodeError, OSError, TypeError):
        return None
    return data if isinstance(data, list) else None


def save_snapshot(catalog: list[dict[str, Any]]) -> None:
    with open(SNAPSHOT_FILE, "w", encoding="utf-8") as f:
        json.dump(catalog, f, indent=4, ensure_ascii=False)
        f.write("\n")


def _num_equal(a: Any, b: Any) -> bool:
    if a is None and b is None:
        return True
    if a is None or b is None:
        return False
    try:
        return math.isclose(float(a), float(b), rel_tol=1e-9, abs_tol=1e-12)
    except (TypeError, ValueError):
        return a == b


def field_snapshot(field: Any) -> tuple | None:
    if not isinstance(field, dict):
        return None
    unc = field.get("uncertainty") or {}
    return (
        field.get("type"),
        field.get("value"),
        unc.get("symmetrical"),
        unc.get("up"),
        unc.get("down"),
    )


def fields_equal(old_field: Any, new_field: Any) -> bool:
    o, n = field_snapshot(old_field), field_snapshot(new_field)
    if o is None and n is None:
        return True
    if o is None or n is None:
        return False
    for ov, nv in zip(o, n):
        if isinstance(ov, (int, float)) or isinstance(nv, (int, float)):
            if not _num_equal(ov, nv):
                return False
        elif ov != nv:
            return False
    return True


def catalog_by_name(catalog: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    out: dict[str, dict[str, Any]] = {}
    for entry in catalog:
        if isinstance(entry, dict) and entry.get("name"):
            out[str(entry["name"])] = entry
    return out


def diff_entries(old_entry: dict[str, Any], new_entry: dict[str, Any]) -> list[str]:
    name = str(new_entry["name"])
    messages: list[str] = []

    if (old_entry.get("Type") or "") != (new_entry.get("Type") or ""):
        messages.append(f"Type updated for system {name}")

    old_simbad = (old_entry.get("simbad") or "").strip() if old_entry.get("simbad") else ""
    new_simbad = (new_entry.get("simbad") or "").strip() if new_entry.get("simbad") else ""
    if old_simbad != new_simbad:
        messages.append(f"SIMBAD link updated for system {name}")

    for field_name in FIELD_KEYS:
        if fields_equal(old_entry.get(field_name), new_entry.get(field_name)):
            continue
        label = FIELD_UPDATE_LABELS.get(field_name, field_name)
        if field_name == "m_bh":
            messages.append(f"Mass updated for system {name}")
        else:
            messages.append(f"{label} updated for system {name}")

    return messages


def diff_catalogs(
    old_catalog: list[dict[str, Any]], new_catalog: list[dict[str, Any]]
) -> list[str]:
    old_by = catalog_by_name(old_catalog)
    new_by = catalog_by_name(new_catalog)
    messages: list[str] = []

    for name in sorted(set(new_by) - set(old_by)):
        messages.append(f"Add system {name}")

    for name in sorted(set(old_by) - set(new_by)):
        messages.append(f"Remove system {name}")

    for name in sorted(set(old_by) & set(new_by)):
        messages.extend(diff_entries(old_by[name], new_by[name]))

    return messages


def _format_values_updated_line(system_names: list[str]) -> str:
    names = sorted({n.strip() for n in system_names if n and n.strip()})
    if not names:
        return "Values updated"
    if len(names) == 1:
        return f"Values updated for system {names[0]}"
    return f"Values updated for systems {', '.join(names)}"


def summarize_bulk_messages(
    messages: list[str],
    *,
    source: str | None = None,
    threshold: int = BULK_THRESHOLD,
) -> list[str]:
    """
    Keep Updates readable:
    - many adds/removes → one summary (optional source name)
    - field/type/SIMBAD updates → one "Values updated for systems …" line
    """
    adds = [m for m in messages if m.startswith("Add system ")]
    removes = [m for m in messages if m.startswith("Remove system ")]
    updated_systems: list[str] = []
    other: list[str] = []
    for m in messages:
        if m.startswith("Add system ") or m.startswith("Remove system "):
            continue
        match = _UPDATE_SYSTEM_RE.match(m)
        if match:
            updated_systems.append(match.group(1))
        else:
            other.append(m)

    source = (source or "").strip() or None
    out: list[str] = []

    if len(adds) >= threshold:
        line = f"Add {len(adds)} systems"
        if source:
            line += f" from {source}"
        out.append(line)
    else:
        out.extend(adds)

    if len(removes) >= threshold:
        line = f"Remove {len(removes)} systems"
        if source:
            line += f" ({source})"
        out.append(line)
    else:
        out.extend(removes)

    if updated_systems:
        out.append(_format_values_updated_line(updated_systems))

    out.extend(other)
    return out


def append_updates(
    messages: list[str],
    day: str | None = None,
    *,
    bump_minor: bool = False,
    version: str | None = None,
    link_text: str | None = None,
    url: str | None = None,
) -> int:
    if not messages:
        return 0
    day = day or format_date()
    entries = load_updates()
    existing = {(e["date"], e["message"]) for e in entries}
    new_msgs = [msg for msg in messages if (day, msg) not in existing]
    if not new_msgs:
        return 0

    from site_version import bump_version, load_version

    if bump_minor:
        version = bump_version("minor")
    elif not version:
        version = load_version()

    link_text = (link_text or "").strip() or None
    url = (url or "").strip() or None

    for msg in new_msgs:
        entry: dict[str, str] = {"date": day, "message": msg, "version": version}
        # Attach hyperlink only on lines that include the linked label (e.g. source name).
        if link_text and url and link_text in msg:
            entry["link_text"] = link_text
            entry["url"] = url
        entries.insert(0, entry)
        existing.add((day, msg))
    save_updates(entries)
    return len(new_msgs)


def record_catalog_changes(
    old_catalog: list[dict[str, Any]] | None,
    new_catalog: list[dict[str, Any]],
    *,
    source: str | None = None,
    source_url: str | None = None,
) -> int:
    """
    Compare old vs new catalogue, append update lines, refresh snapshot.
    If old_catalog is None (no prior JSON), only create snapshot — no auto entries.
    On data changes, bumps site MINOR version (e.g. 1.0.0 → 1.1.0).
    Large add/remove batches are collapsed into one summary line.
    """
    save_snapshot(new_catalog)
    if old_catalog is None:
        return 0
    source = (source or "").strip() or None
    source_url = (source_url or "").strip() or None
    messages = summarize_bulk_messages(
        diff_catalogs(old_catalog, new_catalog),
        source=source,
    )
    return append_updates(
        messages,
        bump_minor=True,
        link_text=source if source_url else None,
        url=source_url if source else None,
    )


def sync_changelog_from_disk(
    *, source: str | None = None, source_url: str | None = None
) -> int:
    """Compare BH_Catalog.json to the last snapshot (for manual JSON edits)."""
    if not JSON_FILE.exists():
        print(f"No {JSON_FILE.name} found.")
        return 0
    with open(JSON_FILE, encoding="utf-8") as f:
        new_catalog = json.load(f)
    if not isinstance(new_catalog, list):
        print("Catalog JSON must be a list.")
        return 0
    old_catalog = load_snapshot()
    if old_catalog is None:
        save_snapshot(new_catalog)
        print(f"Created baseline {SNAPSHOT_FILE.name} (no changelog entries).")
        return 0
    n = record_catalog_changes(
        old_catalog, new_catalog, source=source, source_url=source_url
    )
    if n:
        from site_version import load_version

        print(f"Recorded {n} update(s) in {UPDATES_FILE.name}.")
        print(f"  Site version is now {load_version()}.")
    else:
        print("No catalogue changes detected.")
    return n
