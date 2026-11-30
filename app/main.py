"""One collection run: scrape a budget-sized slice of jobs, score, write to the sheet.

Run daily (Railway cron):   python -m app.main
Local test, no Google:      python -m app.main --dry-run [--max-jobs 3]
"""
import argparse
import logging
import random
import sys
from datetime import datetime, timedelta, timezone

from . import config
from .anomaly import Baseline, score, views_per_hour
from .apify import Apify, ApifyError
from .platforms import PLATFORMS
from .storage import LocalBackend, SheetsBackend, Store

log = logging.getLogger("anmfnd")

NUM_PARAMS = ["monthly_budget_usd", "daily_budget_usd", "results_per_query",
              "anomaly_x_median", "anomaly_x_followers", "min_views",
              "min_reddit_score", "history_rows", "rotation_cursor", "max_age_days"]


def parse_params(raw: dict) -> dict:
    p = {k: v for k, v, _ in config.DEFAULT_PARAMS}
    p.update(raw)
    for k in NUM_PARAMS:
        try:
            p[k] = float(str(p[k]).replace(",", "."))
        except ValueError:
            p[k] = float(dict((d[0], d[1]) for d in config.DEFAULT_PARAMS)[k])
    p["results_per_query"] = max(1, int(p["results_per_query"]))
    p["platforms"] = [s.strip().lower() for s in str(p["platforms"]).split(",")
                      if s.strip().lower() in PLATFORMS]
    p["date_window"] = "day" if str(p["date_window"]).strip() == "day" else "week"
    return p


def build_jobs(queries, platforms):
    """Every (query, platform) pair in a stable shuffled order, so each day's
    slice mixes geos, topics and platforms instead of doing one geo at a time."""
    jobs = [(q, pk) for q in queries for pk in platforms]
    random.Random(42).shuffle(jobs)
    return jobs


def run(store: Store, apify: Apify, max_jobs: int | None = None):
    store.ensure_structure()
    p = parse_params(store.params())
    now = datetime.now(timezone.utc)
    stamp = now.strftime("%Y-%m-%d %H:%M UTC")

    jobs = build_jobs(store.queries(), p["platforms"])
    if not jobs:
        store.log([[stamp, "", "", "", "", 0, 0, 0, 0, "Нет активных запросов или соцсетей"]])
        return

    spent_month = apify.monthly_usage_usd()
    budget = min(p["daily_budget_usd"], p["monthly_budget_usd"] - spent_month)
    log.info("Month spent $%.3f, run budget $%.3f, %d jobs total",
             spent_month, budget, len(jobs))
    if budget <= 0.005:
        store.log([[stamp, "", "", "", "", 0, 0, 0, 0,
                    f"Месячный бюджет исчерпан (потрачено ${spent_month:.2f})"]])
        return

    known = store.known_ids()
    oldest = (now - timedelta(days=p["max_age_days"])).isoformat()
    n = p["results_per_query"]
    cursor = int(p["rotation_cursor"]) % len(jobs)
    spent, done, collected, log_rows = 0.0, 0, [], []

    while done < len(jobs) and (max_jobs is None or done < max_jobs):
        q, pk = jobs[(cursor + done) % len(jobs)]
        plat = PLATFORMS[pk]
        est = plat.estimate(n)
        if spent + est > budget:
            break
        done += 1
        cap = max(plat.min_charge_cap, round(est * 1.5, 2))
        log.info("[%s] %s %s: %s", plat.name, q["geo"], q["topic"], q["keyword"])
        try:
            items, cost = apify.run(
                plat.actor, plat.build_input(q["keyword"], q["lang"], n, p["date_window"]),
                max_charge_usd=cap, max_items=n)
            status = "ок"
        except (ApifyError, Exception) as e:  # one failed job must not stop the run
            items, cost = [], getattr(e, "cost", 0.0)
            status = f"ошибка: {str(e)[:200]}"
            log.warning("%s", status)
        if not cost and items:
            cost = plat.estimate(len(items))  # Apify books some charges with a delay
        spent += cost

        new = 0
        for it in items:
            post = plat.normalize(it)
            if not post or not post.get("id") or not post.get("url"):
                continue
            if not post["published"] or post["published"] < oldest:
                continue  # search can surface old posts; we only want fresh ones
            key = (plat.name, post["id"])
            if key in known:
                continue
            known.add(key)
            post["vph"] = views_per_hour(post, now)
            collected.append((q, plat, post))
            new += 1
        log_rows.append([stamp, plat.name, q["geo"], q["topic"], q["keyword"],
                         len(items), new, 0, round(cost, 4), status])

    # Baseline = recent history + today's batch, so medians exist from day one.
    hist = store.history(int(p["history_rows"]))
    baseline = Baseline([(pl, g, v) for pl, g, _id, v in hist] +
                        [(pl.name, q["geo"], post["vph"]) for q, pl, post in collected])

    post_rows, anomaly_rows, anomalies_by_job = [], [], {}
    for q, plat, post in collected:
        s, reason = score(post, plat.key, plat.name, q["geo"], baseline, p)
        fields = [plat.name, q["geo"], q["topic"], q["keyword"], post["url"],
                  post["author"], post["text"][:500], post["published"][:16].replace("T", " "),
                  post["views"], post["likes"], post["comments"], post["shares"],
                  post["followers"],
                  round(post["vph"], 1) if post["vph"] is not None else None]
        post_rows.append([stamp, post["id"]] + fields + [s or "", "да" if s else ""])
        if s:
            anomaly_rows.append([stamp, s, reason] + fields + [""])
            k = (plat.name, q["keyword"], q["geo"])
            anomalies_by_job[k] = anomalies_by_job.get(k, 0) + 1

    for r in log_rows:
        r[7] = anomalies_by_job.get((r[1], r[4], r[2]), 0)

    anomaly_rows.sort(key=lambda r: -r[1])
    store.append_posts(post_rows)
    store.append_anomalies(anomaly_rows)
    store.log(log_rows or [[stamp, "", "", "", "", 0, 0, 0, 0,
                            f"Бюджета ${budget:.3f} не хватило ни на одно задание"]])
    store.set_param("rotation_cursor", (cursor + done) % len(jobs))
    log.info("Done: %d jobs, %d new posts, %d anomalies, spent ~$%.3f",
             done, len(post_rows), len(anomaly_rows), spent)


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true",
                    help="write to ./local_data/*.csv instead of Google Sheets")
    ap.add_argument("--max-jobs", type=int, default=None)
    args = ap.parse_args(argv)
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")

    if args.dry_run:
        backend = LocalBackend("local_data")
    else:
        if not config.GOOGLE_SERVICE_ACCOUNT_JSON:
            sys.exit("GOOGLE_SERVICE_ACCOUNT_JSON is not set")
        backend = SheetsBackend(config.SPREADSHEET_ID, config.GOOGLE_SERVICE_ACCOUNT_JSON)
    if not config.APIFY_TOKEN:
        sys.exit("APIFY_TOKEN is not set")
    run(Store(backend), Apify(config.APIFY_TOKEN), args.max_jobs)


if __name__ == "__main__":
    main()
