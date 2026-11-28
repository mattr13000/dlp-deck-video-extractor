"""Per-site memory (data/sites.json): the next link from a site starts with what worked last time."""
from __future__ import annotations

import time

from dlp_deck.recovery.strategy import Strategy, site_key


class SiteMemory:
    """Mixin of Recovery. Uses self.sites, self.sites_file, self.lock, self._write."""

    def remembered(self, url: str) -> Strategy:
        with self.lock:
            return Strategy.from_dict(self.sites.get(site_key(url)))

    def remember(self, url: str, strat: Strategy) -> None:
        # The generic extractor is a per-link last resort: it is never remembered for a site.
        strat = Strategy(strat.impersonate, strat.cookies)
        key = site_key(url)
        if not key:
            return
        with self.lock:
            if strat.plain:
                if key not in self.sites:
                    return
                del self.sites[key]
            else:
                self.sites[key] = {**strat.to_dict(), "date": time.time()}
            self._write(self.sites_file, self.sites)

    def forget_sites(self) -> None:
        with self.lock:
            self.sites.clear()
            self._write(self.sites_file, self.sites)
