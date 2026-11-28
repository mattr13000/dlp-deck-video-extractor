"""
dlp-deck site fixes, loaded by yt-dlp as an extractor plugin (server.py puts site_fixes/ on sys.path).

Each fix subclasses a built-in extractor with `plugin_name`, which makes yt-dlp use it instead
of the original. A fix only changes what is still broken upstream, so it goes quiet by itself
once yt-dlp ships its own fix. Remove a fix when the upstream one is released.
"""
import re

from yt_dlp.extractor.beeg import BeegIE
from yt_dlp.utils import traverse_obj


class BeegFixIE(BeegIE, plugin_name="dlpdeck"):
    """Beeg's API answers 400 to video ids with leading zeros (beeg.com/-0882…).
    Upstream: yt-dlp issue #17680, PRs #15783 / #14210 (not merged as of 2026-11)."""

    _LEADING_ZEROS = re.compile(r"(store\.externulls\.com/facts/file/)0+(?=\d)")

    def _download_json(self, url_or_request, video_id, *args, **kwargs):
        if isinstance(url_or_request, str):
            url_or_request = self._LEADING_ZEROS.sub(r"\1", url_or_request)
        data = super()._download_json(url_or_request, video_id, *args, **kwargs)
        if isinstance(data, dict) and "fc_facts" in data:
            self._dlpdeck_video = data
        return data

    def _real_extract(self, url):
        self._dlpdeck_video = None
        info = super()._real_extract(url)
        video = self._dlpdeck_video or {}
        # the title / description moved from file.stuff to file.data[{cd_column, cd_value}]
        for item in traverse_obj(video, ("file", "data", ...)) or []:
            if not isinstance(item, dict):
                continue
            if item.get("cd_column") == "sf_name" and not info.get("title"):
                info["title"] = item.get("cd_value")
            if item.get("cd_column") == "sf_story" and not info.get("description"):
                info["description"] = item.get("cd_value")
        return info
