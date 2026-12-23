"""Server-side languages: OS language detection and the messages the server writes itself.

Download/job messages are sent as codes and translated by the UI; yt-dlp's own errors are passed
through as-is (English).
"""
from __future__ import annotations

import locale
import os
import re
import subprocess

from dlp_deck.core.settings import LANGS, OS_KEY


def detect_os_lang() -> str:
    """UI language of the operating system, reduced to one of LANGS (fallback: en)."""
    code = ""
    try:
        if OS_KEY == "windows":
            import ctypes
            code = locale.windows_locale.get(ctypes.windll.kernel32.GetUserDefaultUILanguage(), "")
        elif OS_KEY == "darwin":
            out = subprocess.run(["defaults", "read", "-g", "AppleLanguages"],
                                 capture_output=True, text=True, timeout=3).stdout
            m = re.search(r"([a-zA-Z]{2})[-_\"]", out)
            code = m.group(1) if m else ""
        if not code:
            code = next((os.environ[v] for v in ("LC_ALL", "LC_MESSAGES", "LANGUAGE", "LANG")
                         if os.environ.get(v)), "")
        if not code:
            code = locale.getlocale()[0] or ""
    except Exception:
        pass
    code = code.lower()
    return next((lang for lang in LANGS if code.startswith(lang)), "en")


OS_LANG = detect_os_lang()

MESSAGES = {
    # API errors
    "host_refused": {"en": "Host refused", "fr": "Host refusé"},
    "origin_refused": {"en": "Origin refused", "fr": "Origine refusée"},
    "bad_content_type": {"en": "Content-Type application/json expected", "fr": "Content-Type application/json attendu"},
    "too_large": {"en": "Request too large", "fr": "Requête trop grosse"},
    "not_found": {"en": "Not found", "fr": "Introuvable"},
    "missing_url": {"en": "Missing URL", "fr": "URL manquante"},
    "already_running": {"en": "Already downloading", "fr": "Déjà en cours de téléchargement"},
    "unknown_job": {"en": "Unknown task", "fr": "Tâche inconnue"},
    "library_unavailable": {"en": "The output folder is missing or unreadable.",
                            "fr": "Le dossier de sortie est introuvable ou illisible."},
    "library_preview_busy": {"en": "Preview generation is busy.", "fr": "Les aperçus sont en cours de génération."},
    "library_preview_missing": {"en": "No preview is available.", "fr": "Aucun aperçu disponible."},
    "file_not_found": {"en": "File not found or not allowed", "fr": "Fichier introuvable ou non autorisé"},
    "invalid_name": {"en": "Invalid name", "fr": "Nom invalide"},
    "name_taken": {"en": "A file with this name already exists", "fr": "Un fichier porte déjà ce nom"},
    "rename_failed": {"en": "Could not rename (file open?): {err}", "fr": "Renommage impossible (fichier ouvert ?) : {err}"},
    "trash_failed": {"en": "Could not move this file to the recycle bin. It may be open in another app.",
                     "fr": "Impossible de mettre ce fichier à la corbeille. Il est peut-être ouvert ailleurs."},
    "missing_folder": {"en": "Missing folder", "fr": "Dossier manquant"},
    "unknown_tool": {"en": "Unknown tool", "fr": "Outil inconnu"},
    "unknown_option": {"en": "Unknown install option", "fr": "Option d'installation inconnue"},
    "unavailable": {"en": "Not available here (missing: {missing})", "fr": "Pas disponible ici (manque : {missing})"},
    "job_running": {"en": "This download is still running", "fr": "Ce téléchargement tourne encore"},
    "install_running": {"en": "Installation already running", "fr": "Installation déjà en cours"},
    "invalid_browser": {"en": "Unknown browser", "fr": "Navigateur inconnu"},
    "ytdlp_busy": {
        "en": "yt-dlp is in use or already updating. Try again when it is idle.",
        "fr": "yt-dlp est en cours d’utilisation ou de mise à jour. Réessaie quand il sera disponible.",
    },
    "playlist_import_failed": {"en": "The download finished, but the playlist couldn’t be saved.",
                               "fr": "Ton téléchargement est terminé, mais la playlist n’a pas pu être enregistrée."},
    "playlist_request": {"en": "Invalid playlist request.", "fr": "Demande de playlist invalide."},
    "playlist_invalid_name": {"en": "Enter a playlist name of up to 120 characters.",
                      "fr": "Entre un nom de playlist de 120 caractères maximum."},
    "playlist_duplicate_name": {"en": "A playlist already has that name.",
                                "fr": "Ce nom de playlist est déjà utilisé."},
    "playlist_not_found": {"en": "This playlist no longer exists.", "fr": "Cette playlist n’existe plus."},
    "playlist_entry_missing": {"en": "This entry is no longer in the playlist.",
                               "fr": "Ce fichier ne figure plus dans la playlist."},
    "playlist_storage": {"en": "Could not read data/playlists.json. Repair or move that file to use playlists.",
                         "fr": "Impossible de lire data/playlists.json. Répare ou déplace ce fichier pour utiliser les playlists."},
    "playlist_write": {"en": "Could not save your playlist changes.",
                       "fr": "Impossible d’enregistrer tes modifications."},
    # console
    "ready": {"en": "dlp-deck ready at {url}", "fr": "dlp-deck prêt sur {url}"},
    "missing": {"en": "MISSING", "fr": "ABSENT"},
    "output": {"en": "Output", "fr": "Sortie"},
    "stop": {"en": "Stops by itself when its last page is closed (or Ctrl+C)",
             "fr": "S'arrête tout seul à la fermeture de sa dernière page (ou Ctrl+C)"},
    "bye": {"en": "Bye.", "fr": "À plus."},
}


def msg(key: str, lang: str = OS_LANG, **kw) -> str:
    entry = MESSAGES.get(key, {})
    return (entry.get(lang) or entry.get("en") or key).format(**kw)
