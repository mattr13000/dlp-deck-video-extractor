"""
dlp-deck site fixes, loaded by yt-dlp as an extractor plugin (server.py puts site_fixes/ on sys.path).

Each fix subclasses a built-in extractor with `plugin_name`, which makes yt-dlp use it instead
of the original. A fix only changes what is still broken upstream, so it goes quiet by itself
once yt-dlp ships its own fix. Remove a fix when the upstream one is released.
"""
import re

from yt_dlp.extractor.beeg import BeegIE
from yt_dlp.utils import ExtractorError, traverse_obj


class BeegFixIE(BeegIE, plugin_name="dlpdeck"):
    """Beeg's API answers 400 to video ids with leading zeros (beeg.com/-0882…).
    Upstream: yt-dlp issues #17680 / #14037, PRs #15783 / #14210 (not merged as of 2026-11)."""

    _LEADING_ZEROS = re.compile(r"(store\.externulls\.com/facts/file/)0+(?=\d)")

    def _download_json(self, url_or_request, video_id, *args, **kwargs):
        if isinstance(url_or_request, str) and "store.externulls.com/" in url_or_request:
            url_or_request = self._LEADING_ZEROS.sub(r"\1", url_or_request)
            # the site's own player sends these; the API may hide the streams without them
            kwargs["headers"] = {"Origin": "https://beeg.com", "Referer": "https://beeg.com/",
                                 **(kwargs.get("headers") or {})}
        data = super()._download_json(url_or_request, video_id, *args, **kwargs)
        if isinstance(data, dict) and "fc_facts" in data:
            self._dlpdeck_video = data
            # Since late 2026 the API can answer without any stream: say it clearly instead of
            # crashing in the upstream code ('NoneType' object has no attribute 'items').
            if not (traverse_obj(data, ("file", "hls_resources"))
                    or traverse_obj(data, ("fc_facts", 0, "hls_resources"))):
                raise ExtractorError(
                    "No video formats found: Beeg's API no longer lists the video streams (the site changed)",
                    video_id=video_id, expected=True)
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
