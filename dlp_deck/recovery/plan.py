"""The recovery plan: which fixes to try for which error class, and how long to wait."""

STEPS = ("impersonate", "cookies", "update", "generic")
# Fixes worth trying for each error class, in order. Classes missing here are final.
FIXES_BY_CLASS = {
    "blocked": ("impersonate", "cookies", "update", "generic"),
    "login": ("cookies", "impersonate"),
    "rate_limited": ("impersonate", "cookies"),
    "extractor": ("update", "impersonate", "generic"),
    "unknown": ("impersonate", "cookies", "update", "generic"),
}
FINAL = ("unavailable", "geo", "unsupported", "ffmpeg", "disk", "cancelled")   # no fix can help
MAX_ATTEMPTS = 7
NETWORK_BACKOFF = (3, 10)          # seconds before each network retry (2 retries)
RATE_LIMIT_WAIT = 20               # seconds to wait once on HTTP 429
UPDATE_INTERVAL = 24 * 3600        # automatic nightly update: at most once a day
UPDATE_IDLE_TIMEOUT = 120          # wait this long for other downloads to finish before updating
COOKIE_CACHE_TTL = 600             # browser cookie detection is cached for 10 min
IMPERSONATE_TARGET = "chrome"
