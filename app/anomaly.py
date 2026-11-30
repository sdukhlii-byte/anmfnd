"""Anomaly scoring.

A post is anomalous when it clearly outperforms what is normal:
  * velocity: views per hour vs the median of the same platform+geo
    (falls back to the platform-wide median while history is short);
  * reach: views vs the author's follower count, i.e. it spread far
    beyond the author's own audience.
Score = the larger of the two ratios. Thresholds come from the sheet.
"""
from datetime import datetime, timezone
from statistics import median

MIN_SAMPLES = 8


def views_per_hour(post, now=None) -> float | None:
    if post.get("views") is None or not post.get("published"):
        return None
    now = now or datetime.now(timezone.utc)
    published = datetime.fromisoformat(post["published"])
    hours = max((now - published).total_seconds() / 3600, 1.0)
    return post["views"] / hours


class Baseline:
    def __init__(self, samples):
        """samples: iterable of (platform, geo, vph)."""
        self.by_seg, self.by_platform = {}, {}
        for platform, geo, vph in samples:
            if vph is None or vph <= 0:
                continue
            self.by_seg.setdefault((platform, geo), []).append(vph)
            self.by_platform.setdefault(platform, []).append(vph)

    def median(self, platform, geo):
        seg = self.by_seg.get((platform, geo), [])
        if len(seg) >= MIN_SAMPLES:
            return median(seg), f"{platform}·{geo}"
        allp = self.by_platform.get(platform, [])
        if len(allp) >= MIN_SAMPLES:
            return median(allp), platform
        return None, None


def score(post, platform_key, platform_name, geo, baseline: Baseline, p: dict):
    """Returns (score, reason). score 0 = not anomalous."""
    views = post.get("views") or 0
    min_views = p["min_reddit_score"] if platform_key == "reddit" else p["min_views"]
    if views < min_views:
        return 0.0, ""

    unit = "апвоутов" if platform_key == "reddit" else "просмотров"
    best, reasons = 0.0, []

    vph = post.get("vph")
    med, seg = baseline.median(platform_name, geo)
    if vph and med:
        x = vph / med
        if x >= p["anomaly_x_median"]:
            reasons.append(f"{unit}/час в {x:.0f}× выше медианы ({seg})")
        best = max(best, x if x >= p["anomaly_x_median"] else 0)

    followers = post.get("followers")
    if followers is not None:
        x = views / max(followers, 100)
        if x >= p["anomaly_x_followers"]:
            reasons.append(f"{unit} в {x:.0f}× больше подписчиков автора ({followers})")
            best = max(best, x)

    return (round(best, 1), "; ".join(reasons)) if reasons else (0.0, "")
