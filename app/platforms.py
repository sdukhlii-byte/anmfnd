"""Per-platform Apify actor inputs and result normalization.

Every adapter turns a raw actor item into a common Post dict:
    id, url, author, text, published (ISO, UTC), views, likes, comments,
    shares, followers (None if unknown)
For Reddit, "views" holds the post score (upvotes): Reddit has no public views.
"""
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Callable


def _int(v):
    try:
        return int(float(v))
    except (TypeError, ValueError):
        return None


_SURROGATES = re.compile(r"\\u(d[89ab][0-9a-f]{2})\\u(d[c-f][0-9a-f]{2})", re.I)


def _text(v) -> str:
    """Some actors leave emoji as literal \\ud83d\\ude00 escapes; decode them."""
    if not v:
        return ""
    return _SURROGATES.sub(
        lambda m: chr(0x10000 + ((int(m[1], 16) - 0xD800) << 10) + int(m[2], 16) - 0xDC00),
        str(v))


def _iso(v) -> str:
    """Accept ISO strings, unix seconds, or Twitter-style dates; return ISO UTC."""
    if v in (None, ""):
        return ""
    if isinstance(v, (int, float)) or (isinstance(v, str) and v.isdigit()):
        return datetime.fromtimestamp(int(v), tz=timezone.utc).isoformat()
    for fmt in (None, "%a %b %d %H:%M:%S %z %Y"):
        try:
            dt = (datetime.fromisoformat(v.replace("Z", "+00:00")) if fmt is None
                  else datetime.strptime(v, fmt))
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.astimezone(timezone.utc).isoformat()
        except ValueError:
            continue
    return ""


@dataclass
class Platform:
    key: str
    name: str
    actor: str
    price_per_result: float   # USD, used to plan the daily budget
    price_per_run: float      # fixed start fee, USD
    min_charge_cap: float     # some actors refuse a lower maxTotalChargeUsd
    build_input: Callable[[str, str, int, str], dict]
    normalize: Callable[[dict], dict]

    def estimate(self, n: int) -> float:
        return self.price_per_run + n * self.price_per_result


# ---------- TikTok ----------
def _tiktok_input(keyword, lang, n, window):
    return {
        "searchQueries": [keyword],
        "searchSection": "/video",
        "resultsPerPage": n,
        "videoSearchDateFilter": "PAST_24_HOURS" if window == "day" else "PAST_WEEK",
    }


def _tiktok_norm(it):
    a = it.get("authorMeta") or {}
    return dict(
        id=str(it.get("id")), url=it.get("webVideoUrl"),
        author=a.get("name") or "", text=_text(it.get("text")),
        published=_iso(it.get("createTimeISO") or it.get("createTime")),
        views=_int(it.get("playCount")), likes=_int(it.get("diggCount")),
        comments=_int(it.get("commentCount")), shares=_int(it.get("shareCount")),
        followers=_int(a.get("fans")),
    )


# ---------- Instagram ----------
def _insta_input(keyword, lang, n, window):
    return {
        "hashtags": [keyword.replace(" ", "").lower()],
        "resultsType": "posts",
        "resultsLimit": n,
    }


def _insta_norm(it):
    return dict(
        id=str(it.get("id") or it.get("shortCode")), url=it.get("url"),
        author=it.get("ownerUsername") or "", text=it.get("caption") or "",
        published=_iso(it.get("timestamp")),
        views=_int(it.get("videoPlayCount") or it.get("videoViewCount")),
        likes=_int(it.get("likesCount")), comments=_int(it.get("commentsCount")),
        shares=None, followers=None,
    )


# ---------- YouTube ----------
def _yt_input(keyword, lang, n, window):
    return {
        "searchQueries": [keyword],
        "maxResults": n,
        "maxResultsShorts": 0,
        "maxResultStreams": 0,
        "dateFilter": "today" if window == "day" else "week",
        "sortingOrder": "views",
    }


def _yt_norm(it):
    return dict(
        id=str(it.get("id")), url=it.get("url"),
        author=it.get("channelName") or "", text=it.get("title") or "",
        published=_iso(it.get("date")),
        views=_int(it.get("viewCount")), likes=_int(it.get("likes")),
        comments=_int(it.get("commentsCount")), shares=None,
        followers=_int(it.get("numberOfSubscribers")),
    )


# ---------- X / Twitter ----------
def _tw_input(keyword, lang, n, window):
    return {
        "searchTerms": [keyword],
        "maxItems": n,
        "sort": "Top",
        "tweetLanguage": lang,
    }


def _tw_norm(it):
    a = it.get("author") or {}
    return dict(
        id=str(it.get("id")), url=it.get("url"),
        author=a.get("userName") or "", text=it.get("fullText") or it.get("text") or "",
        published=_iso(it.get("createdAt")),
        views=_int(it.get("viewCount")), likes=_int(it.get("likeCount")),
        comments=_int(it.get("replyCount")),
        shares=_int(it.get("retweetCount")),
        followers=_int(a.get("followers")),
    )


# ---------- Reddit ----------
def _reddit_input(keyword, lang, n, window):
    return {
        "searchQueries": [keyword],
        "maxPostsPerSource": n,
        "sort": "top",
        "timeFilter": "day" if window == "day" else "week",
        "includeComments": False,
    }


def _reddit_norm(it):
    if it.get("type") not in (None, "post"):
        return None
    title = it.get("title") or ""
    body = it.get("selfText") or ""
    return dict(
        id=str(it.get("id")), url=it.get("permalink") or it.get("url"),
        author=f"r/{it.get('subreddit')} · u/{it.get('author')}",
        text=(title + ("\n" + body if body else "")),
        published=_iso(it.get("createdAt")),
        views=_int(it.get("score")), likes=_int(it.get("score")),
        comments=_int(it.get("numComments")), shares=None, followers=None,
    )


# ---------- Threads ----------
def _threads_input(keyword, lang, n, window):
    return {
        "mode": "search",
        "keywords": [keyword],
        "max_posts": max(n, 10),
        "search_filter": "recent" if window == "day" else "top",
    }


def _threads_norm(it):
    if it.get("record_type") not in (None, "post"):
        return None
    return dict(
        id=str(it.get("post_code")), url=it.get("post_url"),
        author=it.get("username") or "", text=it.get("text_content") or "",
        published=_iso(it.get("created_at")),
        views=_int(it.get("view_count")), likes=_int(it.get("like_count")),
        comments=_int(it.get("reply_count")), shares=_int(it.get("repost_count")),
        followers=_int(it.get("followers_count")),
    )


PLATFORMS = {
    p.key: p for p in [
        # TikTok's date filter adds ~$0.0013 per result on top of $0.0037.
        Platform("tiktok", "TikTok", "clockworks/tiktok-scraper",
                 0.0050, 0.001, 0.50, _tiktok_input, _tiktok_norm),
        Platform("instagram", "Instagram", "apify/instagram-hashtag-scraper",
                 0.0026, 0.0, 0.05, _insta_input, _insta_norm),
        Platform("youtube", "YouTube", "streamers/youtube-scraper",
                 0.0053, 0.0, 0.05, _yt_input, _yt_norm),
        Platform("twitter", "X/Twitter", "apidojo/tweet-scraper",
                 0.0004, 0.0, 0.05, _tw_input, _tw_norm),
        Platform("reddit", "Reddit", "automation-lab/reddit-scraper",
                 0.00115, 0.003, 0.05, _reddit_input, _reddit_norm),
        Platform("threads", "Threads", "futurizerush/meta-threads-scraper",
                 0.009, 0.02, 0.50, _threads_input, _threads_norm),
    ]
}
