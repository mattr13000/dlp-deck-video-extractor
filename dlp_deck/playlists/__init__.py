"""Store user playlists independently of history and media access permissions."""
from __future__ import annotations

import json
import os
import re
from datetime import datetime, timezone
from pathlib import Path
from unicodedata import category
from uuid import uuid4

from dlp_deck.core.errors import AppError
from dlp_deck.core.settings import PLAYLISTS_FILE
from dlp_deck.core.state import STATE
from dlp_deck.core.storage import write_json
from dlp_deck.files.access import is_servable
from dlp_deck.library import media_kind

MAX_NAME = 120
MAX_PATH = 32767
ID = re.compile(r"[0-9a-f]{32}")
FIELDS = {
    "create": {"name", "path"}, "rename": {"id", "name"}, "delete": {"id"},
    "add": {"id", "path"}, "remove": {"id", "path"}, "move": {"id", "path", "target"},
}


def _text(value, limit):
    return (isinstance(value, str) and 0 < len(value) <= limit
            and not any(ord(c) < 32 or 0xD800 <= ord(c) <= 0xDFFF for c in value))


def _id(value):
    return isinstance(value, str) and ID.fullmatch(value)


def path_key(path):
    return os.path.normcase(os.path.abspath(path))


def _path(value):
    return _text(value, MAX_PATH) and Path(value).is_absolute()


def _valid(playlist):
    return (isinstance(playlist, dict) and _id(playlist.get("id"))
            and _text(playlist.get("name"), MAX_NAME) and playlist["name"] == playlist["name"].strip()
            and all(_text(playlist.get(key), 64) for key in ("created", "updated"))
            and ("source" not in playlist or _valid_source(playlist["source"]))
            and isinstance(playlist.get("imported", {}), dict)
            and all(_path(path) for path in playlist.get("imported", {}).values())
            and isinstance(playlist.get("paths"), list)
            and all(_path(path) for path in playlist["paths"])
            and len({path_key(path) for path in playlist["paths"]}) == len(playlist["paths"]))


def _valid_source(source):
    return (isinstance(source, list) and len(source) in (1, 2)
            and all(isinstance(part, str) and _text(part, len(part)) for part in source))


def _read():
    try:
        playlists = json.loads(PLAYLISTS_FILE.read_text(encoding="utf-8"))
        if (isinstance(playlists, list) and all(_valid(p) for p in playlists)
                and len({p["id"] for p in playlists}) == len(playlists)
                and len({p["name"].casefold() for p in playlists}) == len(playlists)):
            return playlists
    except FileNotFoundError:
        return []
    except (OSError, ValueError, RecursionError):
        pass
    raise AppError("playlist_storage", 409)


def _save(playlists):
    try:
        write_json(PLAYLISTS_FILE, playlists)
    except OSError as exc:
        raise AppError("playlist_write", 503) from exc


def _now():
    return datetime.now(timezone.utc).isoformat()


def _servable(path):
    try:
        return bool(media_kind(Path(path)) and is_servable(Path(path)))
    except (OSError, ValueError, RuntimeError):
        return False


def list_playlists():
    with STATE.lock:
        snapshot = _read()
    return [{"id": p["id"], "name": p["name"],
             "items": [{"path": path, "available": _servable(path)} for path in p["paths"]]}
            for p in snapshot]


def _validate(body):
    action = body.get("action")
    if not isinstance(action, str) or action not in FIELDS or body.keys() - FIELDS[action] - {"action"}:
        raise AppError("playlist_request")
    if "id" in FIELDS[action] and not _id(body.get("id")):
        raise AppError("playlist_request")
    if "name" in FIELDS[action]:
        name = body.get("name")
        if not isinstance(name, str) or len(name) > MAX_NAME or not _text(name.strip(), MAX_NAME):
            raise AppError("playlist_invalid_name")
    for field in FIELDS[action] & {"path", "target"}:
        if action == "create" and field not in body:
            continue
        if not _path(body.get(field)):
            raise AppError("playlist_request")
    return action


def _name(playlists, body):
    name = body["name"].strip()
    if any(p["id"] != body.get("id") and p["name"].casefold() == name.casefold() for p in playlists):
        raise AppError("playlist_duplicate_name", 409)
    return name


def _edit_paths(paths, body, action):
    path = body["path"]
    keys = [path_key(item) for item in paths]
    key = path_key(path)
    if action == "add":
        if key in keys:
            return False
        if not _servable(path):
            raise AppError("file_not_found", 404)
        paths.append(path)
    elif key not in keys:
        raise AppError("playlist_entry_missing", 404)
    elif action == "remove":
        paths.pop(keys.index(key))
    else:
        target = path_key(body["target"])
        if target not in keys:
            raise AppError("playlist_entry_missing", 404)
        paths.insert(keys.index(target), paths.pop(keys.index(key)))
    return True


def mutate(body):
    action = _validate(body)
    with STATE.lock:
        playlists = _read()
        if action == "create":
            name = _name(playlists, body)
            playlist = {"id": uuid4().hex, "name": name, "created": _now(), "paths": []}
            if "path" in body:
                _edit_paths(playlist["paths"], body, "add")
            playlists.append(playlist)
        else:
            playlist = next((p for p in playlists if p["id"] == body["id"]), None)
            if playlist is None:
                raise AppError("playlist_not_found", 404)
            if action == "delete":
                playlists.remove(playlist)
            elif action == "rename":
                playlist["name"] = _name(playlists, body)
            elif not _edit_paths(playlist["paths"], body, action):
                return {"id": playlist["id"], "duplicate": True}
        playlist["updated"] = _now()
        _save(playlists)
        return {"id": playlist["id"]}


def _import_name(title, playlists):
    name = "".join(c for c in title if category(c) not in {"Cc", "Cs"}).strip()
    name = name[:MAX_NAME].rstrip() or "Playlist"
    used = {p["name"].casefold() for p in playlists}
    candidate, number = name, 2
    while candidate.casefold() in used:
        suffix = f" ({number})"
        candidate = name[:MAX_NAME - len(suffix)].rstrip() + suffix
        number += 1
    return candidate


def _source(info, url):
    """Identify a source even when its address varies, unless the extractor's id is not unique."""
    extractor, source_id = info.get("extractor_key") or info.get("extractor"), info.get("id")
    # Generic ids are the end of the address; every tab of a channel has the channel's id.
    shared = extractor == "Generic" or source_id == info.get("channel_id")
    for source in ([] if shared else [[extractor, source_id]]) + [[info.get("webpage_url")]]:
        if _valid_source(source):
            return source
    return [url]


def _item_ids(info):
    """Map each downloaded file to the id of its item at the source."""
    ids = {}
    for entry in info.get("entries") or []:
        if not entry:
            continue
        ids.update(_item_ids(entry))
        if isinstance(entry.get("id"), str):
            ids.update({path_key(download["filepath"]): entry["id"]
                        for download in entry.get("requested_downloads") or [] if download.get("filepath")})
    return ids


def _merge(playlist, files, ids):
    """Add new items at the end. File names hold the source position, so known items go by id."""
    paths, imported = playlist["paths"], playlist.setdefault("imported", {})
    for path in files:
        keys = [path_key(item) for item in paths]
        item = ids.get(path_key(path))
        known = imported.get(item)
        if path_key(path) not in keys:
            if known is None:
                paths.append(path)
            elif path_key(known) in keys and not _servable(known):
                paths[keys.index(path_key(known))] = path   # the file was lost: repair the entry in place
            else:
                continue   # already there under another name, or removed by the user
        if item is not None:
            imported[item] = path


def import_download(info, url, files):
    """Append completed media in extractor order, after the job enters history."""
    source = _source(info, url)
    with STATE.lock:
        files = [path for path in files if _path(path) and _servable(path)]
        if not files:
            return
        playlists = _read()
        playlist = next((p for p in playlists if p.get("source") == source), None)
        if playlist is None:
            name = _import_name(info.get("title") or "", playlists)
            playlist = {"id": uuid4().hex, "name": name, "created": _now(), "paths": [],
                        "source": source, "imported": {}}
            playlists.append(playlist)
        before = list(playlist["paths"])
        _merge(playlist, files, _item_ids(info))
        if playlist["paths"] != before:
            playlist["updated"] = _now()
            _save(playlists)


def forget_file(path):
    """Remove a deleted file from every playlist while the caller holds the state lock."""
    playlists = _read()
    changed = False
    for playlist in playlists:
        kept = [item for item in playlist["paths"] if path_key(item) != path_key(path)]
        if len(kept) != len(playlist["paths"]):
            playlist.update(paths=kept, updated=_now())
            changed = True
    if changed:
        _save(playlists)


def follow_rename(old, new):
    """Update matching entries while the caller holds the state lock."""
    playlists = _read()
    old_key, new_key = path_key(old), path_key(new)
    changed = False
    for playlist in playlists:
        paths = playlist["paths"]
        for item, path in playlist.get("imported", {}).items():
            if path_key(path) == old_key:
                playlist["imported"][item] = new
                changed = True
        if not any(path_key(path) == old_key for path in paths):
            continue
        seen = set()
        updated = []
        for path in paths:
            key = path_key(path)
            if key == old_key:
                key, path = new_key, new
            if key not in seen:
                updated.append(path)
                seen.add(key)
        playlist.update(paths=updated, updated=_now())
        changed = True
    if changed:
        _save(playlists)
