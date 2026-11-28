"""
Automatic recovery for yt-dlp failures.

When an attempt fails, the error is sorted into a class (blocked, login, network…) and the
next useful fix for that class is tried:

    browser impersonation  ->  browser cookies  ->  yt-dlp nightly update  ->  generic extractor

Network errors are simply retried with a growing delay. Errors no fix can help with
(video removed, geo-blocked, unsupported site…) stop at once with a clear class.

What worked is remembered per site (data/sites.json), so the next link from that site
starts with it. yt-dlp is always imported through `ytdlp()`, because a nightly update
reloads the package while the server keeps running.

Files:
    plan.py          which fixes to try for which error class, retry delays
    classify.py      exception -> error class + HTTP status
    strategy.py      the fixes applied to one attempt, as yt-dlp options
    browsers.py      browser list + "whose cookies can be read?"
    site_memory.py   per-site memory of what worked
    updater.py       yt-dlp nightly update + hot reload
    engine.py        Recovery: the retry loop that ties it all together
    ytdlp_loader.py  access to the (reloadable) yt-dlp package
    errors.py        exceptions raised by the loop and the download hooks
"""
from dlp_deck.recovery.browsers import BROWSERS
from dlp_deck.recovery.classify import classify
from dlp_deck.recovery.engine import Recovery
from dlp_deck.recovery.errors import AttemptError, RecoveryFailed, Stalled
from dlp_deck.recovery.plan import NETWORK_BACKOFF
from dlp_deck.recovery.strategy import Strategy, site_key
from dlp_deck.recovery.ytdlp_loader import clean_message, extract, ytdlp, ytdlp_version

__all__ = ["BROWSERS", "classify", "Recovery", "AttemptError", "RecoveryFailed", "Stalled", "NETWORK_BACKOFF",
           "Strategy", "site_key", "clean_message", "extract", "ytdlp", "ytdlp_version"]
