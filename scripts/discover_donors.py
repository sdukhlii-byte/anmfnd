"""Find donor accounts: search every geo x topic on each platform, rank authors.

Step 1 (costs money):  python scripts/discover_donors.py fetch OUT_DIR
Step 2 (free):         python scripts/discover_donors.py rank OUT_DIR > candidates.csv

Ranking favours authors that show up for several queries and have a big,
engaged audience. The output is a candidate list for a human to curate.
"""
import csv
import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from statistics import median

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))
from app import config  # noqa: E402
from app.apify import Apify  # noqa: E402

# Seed subreddits to verify; search adds more.
SUBREDDITS = ["sportsbook", "sportsbetting", "gambling", "onlinegambling",
              "CryptoCurrency", "Bitcoin", "CryptoMarkets", "futebol", "brasil",
              "Kazakhstan", "Finanzen", "wallstreetbetsGER", "spain", "Turkey",
              "BitcoinBeginners"]


def rows():
    """(geo, lang, topic, first_keyword) for every seeded query row."""
    return [(g, l, t, k.split(",")[0].strip()) for g, l, t, k in config.DEFAULT_QUERIES]


def fetch(out):
    os.makedirs(out, exist_ok=True)
    api = Apify(config.APIFY_TOKEN)
    r = rows()
    kw = [x[3] for x in r]
    jobs = {
        "tiktok": ("clockworks/tiktok-scraper",
                   {"searchQueries": kw, "searchSection": "/video", "resultsPerPage": 4},
                   0.6, 110),
        "youtube": ("streamers/youtube-scraper",
                    {"searchQueries": kw, "maxResults": 4, "maxResultsShorts": 0,
                     "maxResultStreams": 0}, 0.6, 110),
        "reddit_subs": ("automation-lab/reddit-scraper",
                        {"urls": [f"https://www.reddit.com/r/{s}/" for s in SUBREDDITS],
                         "maxPostsPerSource": 3, "sort": "top", "timeFilter": "week"},
                        0.1, 60),
        "reddit_search": ("automation-lab/reddit-scraper",
                          {"searchQueries": kw, "maxPostsPerSource": 3, "sort": "top",
                           "timeFilter": "year"}, 0.15, 90),
    }
    for lang in sorted({x[1] for x in r}):
        terms = [x[3] for x in r if x[1] == lang]
        jobs[f"twitter_{lang}"] = ("apidojo/tweet-scraper",
                                   {"searchTerms": terms, "maxItems": 100, "sort": "Top",
                                    "tweetLanguage": lang, "includeSearchTerms": True},
                                   0.1, 100)
    for g, l, t, k in r:
        jobs[f"instagram_{g}_{t}"] = ("apify/instagram-scraper",
                                      {"search": k, "searchType": "user", "searchLimit": 3,
                                       "resultsType": "details"}, 0.05, 3)

    def one(name):
        path = os.path.join(out, f"{name}.json")
        if os.path.exists(path):
            return name, "cached", 0
        actor, inp, cap, n = jobs[name]
        try:
            items, cost = api.run(actor, inp, max_charge_usd=cap, max_items=n)
        except Exception as e:  # keep going, report at the end
            return name, f"error {e}", getattr(e, "cost", 0)
        json.dump(items, open(path, "w"), ensure_ascii=False)
        return name, len(items), cost

    with ThreadPoolExecutor(3) as ex:
        for name, res, cost in ex.map(one, jobs):
            print(f"{name}: {res} (${cost:.3f})", file=sys.stderr)


def load(out, prefix):
    for f in sorted(os.listdir(out)):
        if f.startswith(prefix) and f.endswith(".json"):
            yield f[:-5], json.load(open(os.path.join(out, f)))


def rank(out):
    by_kw = {k.strip().lower(): (g, t) for g, l, t, ks in config.DEFAULT_QUERIES
             for k in ks.split(",")}
    cands = {}  # (platform, handle) -> dict

    def add(platform, handle, url, geo, topic, followers, views, text):
        if not handle:
            return
        c = cands.setdefault((platform, handle), dict(
            platform=platform, handle=handle, url=url, geos=set(), topics=set(),
            followers=0, views=[], sample=""))
        c["geos"].add(geo)
        c["topics"].add(topic)
        c["followers"] = max(c["followers"], followers or 0)
        if views is not None:
            c["views"].append(views)
        c["sample"] = c["sample"] or (text or "")[:120].replace("\n", " ")

    for _, items in load(out, "tiktok"):
        for it in items:
            a = it.get("authorMeta") or {}
            g, t = by_kw.get((it.get("searchQuery") or "").lower(), ("?", "?"))
            add("tiktok", a.get("name"), a.get("profileUrl"), g, t, a.get("fans"),
                it.get("playCount"), it.get("text"))
    for _, items in load(out, "youtube"):
        for it in items:
            g, t = by_kw.get((it.get("input") or "").lower(), ("?", "?"))
            add("youtube", it.get("channelUsername") or it.get("channelName"),
                it.get("channelUrl"), g, t, it.get("numberOfSubscribers"),
                it.get("viewCount"), it.get("title"))
    for name, items in load(out, "twitter"):
        for it in items:
            a = it.get("author") or {}
            term = it.get("searchTerm") or ""
            g, t = by_kw.get(term.lower(), ("?", "?"))
            add("twitter", a.get("userName"), a.get("url"), g, t, a.get("followers"),
                it.get("viewCount"), it.get("fullText") or it.get("text"))
    for name, items in load(out, "instagram"):
        _, g, t = name.split("_", 2)
        for it in items:
            add("instagram", it.get("username"), it.get("url") or
                f"https://www.instagram.com/{it.get('username')}/", g, t,
                it.get("followersCount"), None,
                it.get("biography") or it.get("fullName"))
    for name, items in load(out, "reddit"):
        for it in items:
            if it.get("type") not in (None, "post"):
                continue
            sub = it.get("subreddit")
            kw = (it.get("searchQuery") or "").lower()
            g, t = by_kw.get(kw, ("?", "?"))
            add("reddit", sub, f"https://www.reddit.com/r/{sub}/", g, t,
                it.get("subredditSubscribers"), it.get("score"), it.get("title"))

    w = csv.writer(sys.stdout)
    w.writerow(["platform", "handle", "url", "geos", "topics", "followers",
                "hits", "median_views", "sample"])
    for c in sorted(cands.values(), key=lambda c: (c["platform"], -len(c["views"] or [0]),
                                                   -c["followers"])):
        w.writerow([c["platform"], c["handle"], c["url"], ",".join(sorted(c["geos"])),
                    ",".join(sorted(c["topics"])), c["followers"],
                    max(len(c["views"]), 1),
                    int(median(c["views"])) if c["views"] else "", c["sample"]])


if __name__ == "__main__":
    {"fetch": fetch, "rank": rank}[sys.argv[1]](sys.argv[2])
