"""Minimal Apify REST client: run an actor, wait, fetch items, report cost."""
import time

import requests

API = "https://api.apify.com/v2"


class ApifyError(RuntimeError):
    def __init__(self, msg: str, cost: float = 0.0):
        super().__init__(msg)
        self.cost = cost


class Apify:
    def __init__(self, token: str):
        self.s = requests.Session()
        if token:
            self.s.headers["Authorization"] = f"Bearer {token}"

    def _get(self, path, **params):
        r = self.s.get(f"{API}{path}", params=params, timeout=60)
        r.raise_for_status()
        return r.json()

    def monthly_usage_usd(self) -> float:
        data = self._get("/users/me/limits")["data"]
        return float(data["current"].get("monthlyUsageUsd") or 0)

    def run(self, actor: str, run_input: dict, max_charge_usd: float,
            max_items: int, timeout_s: int = 600) -> tuple[list, float]:
        """Run an actor to completion. Returns (items, cost_usd)."""
        actor_path = actor.replace("/", "~")
        r = self.s.post(
            f"{API}/acts/{actor_path}/runs",
            params={
                "maxTotalChargeUsd": f"{max_charge_usd:.2f}",
                "maxItems": max_items,
                "timeout": timeout_s,
                "waitForFinish": 60,
            },
            json=run_input,
            timeout=90,
        )
        if r.status_code >= 400:
            raise ApifyError(f"{actor}: {r.status_code} {r.text[:300]}")
        run = r.json()["data"]

        deadline = time.time() + timeout_s + 120
        while run["status"] in ("READY", "RUNNING", "TIMING-OUT", "ABORTING"):
            if time.time() > deadline:
                raise ApifyError(f"{actor}: run {run['id']} did not finish in time")
            run = self._get(f"/actor-runs/{run['id']}", waitForFinish=60)["data"]

        cost = float(run.get("usageTotalUsd") or 0)
        # ABORTED/TIMED-OUT runs still keep the items collected so far.
        if run["status"] == "FAILED":
            raise ApifyError(f"{actor}: run {run['id']} failed "
                             f"({run.get('statusMessage') or ''})", cost)
        items = self._get(f"/datasets/{run['defaultDatasetId']}/items",
                          clean="true", limit=max_items * 3)
        return items, cost
