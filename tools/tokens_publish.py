#!/usr/bin/env python3
"""Publish Claude Code token totals to /home/tokens.json for the homepage counter.

Runs ccusage (pinned) on this Mac's Claude Code logs. Only daily token counts and
the API-price estimate leave the machine; no prompts, projects or model names.
Started every 30 minutes by ~/Library/LaunchAgents/com.dhruva1231.site.tokens.plist.
"""
import json, os, subprocess, sys, time
from datetime import datetime, timezone
from pathlib import Path

SITE = Path(os.environ.get("SITE_REPO", "~/dhruva1231.github.io")).expanduser()
OUT = SITE / "home" / "tokens.json"
CCUSAGE = ["npx", "-y", "ccusage@20.0.26", "daily", "--json", "--timezone", "America/Los_Angeles"]


def git(*args):
    for attempt in range(3):
        r = subprocess.run(["git", "-C", str(SITE), *args], capture_output=True, text=True)
        if r.returncode == 0:
            return r.stdout
        if "index.lock" not in r.stderr or attempt == 2:
            raise SystemExit(f"git {' '.join(args)} failed: {r.stderr.strip()}")
        time.sleep(20)  # the todo publisher shares this repo


def main():
    env = {**os.environ, "PATH": "/opt/homebrew/bin:/usr/local/bin:" + os.environ.get("PATH", "")}
    raw = json.loads(subprocess.run(CCUSAGE, check=True, capture_output=True, text=True, env=env).stdout)
    daily = [{"date": d["period"], "tokens": d["totalTokens"]} for d in raw["daily"]]
    body = {"totalTokens": raw["totals"]["totalTokens"], "totalCost": round(raw["totals"]["totalCost"], 2), "daily": daily}
    try:
        old = json.loads(OUT.read_text())
        old.pop("generatedAt", None)
    except (OSError, ValueError):
        old = None
    if old == body and "--force" not in sys.argv:
        print("tokens: no change")
        return
    # Fast-forward only: the checkout is never clean (ICW.JPG and icw.JPG collide on macOS),
    # so a rebase pull refuses. If main has diverged, push fails and the next run retries.
    git("fetch", "-q")
    git("merge", "-q", "--ff-only", "@{u}")
    now = datetime.now(timezone.utc)
    OUT.write_text(json.dumps({"generatedAt": now.isoformat(timespec="seconds").replace("+00:00", "Z"), **body}, separators=(",", ":")) + "\n")
    git("add", "--", "home/tokens.json")
    git("commit", "-q", "-m", f"tokens: refresh {now:%Y-%m-%dT%H:%M}Z", "--", "home/tokens.json")
    git("push", "-q")
    print(f"tokens: published {body['totalTokens']:,}")


if __name__ == "__main__":
    main()
