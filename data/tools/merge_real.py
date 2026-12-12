#!/usr/bin/env python3
"""Put real aggregates into the data map's three files.

  python3 data/tools/merge_real.py REAL_JSON [folder]

REAL_JSON comes from Northstar (scripts/export_datamap.py in the private repo). It holds, per source, the total, the
first and last day, the last ingest and the events per hour, and per person the monthly counts by channel under an
alias. It holds no names, numbers, addresses, text, subjects, URLs or titles.

Run build_sources.py first, so the folder's sources.json is the public copy. Each source in REAL_JSON gets its real
count and dates, "data": "real" and the status "ingested". Every other source gets "data": "sample" and keeps its made-up activity for the
year generate_sample.py covers. The made-up people are dropped: the people view shows only real people, by alias.
"""
import json, sys
from datetime import date
from pathlib import Path

sys.dont_write_bytecode = True   # no __pycache__ in the site repo
sys.path.insert(0, str(Path(__file__).resolve().parent))
import build_sources, generate_sample as g   # noqa: E402


def main():
    real = json.loads(Path(sys.argv[1]).read_text())
    folder = Path(sys.argv[2]) if len(sys.argv) > 2 else Path(__file__).resolve().parent.parent
    doc = json.loads((folder / "sources.json").read_text())
    start, days = date.fromisoformat(real["start"]), int(real["days"])
    done = set()
    for s in doc["sources"]:
        r = real["sources"].get(s["id"])
        if r and r["count"]:
            s.update(count=r["count"], countReal=True, unit=r["unit"], range=[r["first"], r["last"]], rangeReal=True,
                     data="real", updated=r["updated"], status="ingested")   # real data means Northstar reads it
            done.add(s["id"])
        else:
            s["data"] = "sample"
    doc.update(sample=False, generated=real["generated"], note="Public copy. Sources marked real carry Northstar's own "
               "totals and hourly counts. Restricted sources are folded into generic tiles. Made by tools/merge_real.py.")

    # made-up activity for everything else, over generate_sample's fixed year, moved into the real date range
    g.rng.seed(g.SEED)
    awake = g.awake_hours()
    mood, m = [], 0
    for _ in range(g.DAYS):
        m = .7 * m + g.rng.gauss(0, .22)
        mood.append(2.718281828459045 ** m)
    shift = (g.START - start).days * 24
    series = {}
    for s in doc["sources"]:
        if s["id"] in done or s["shape"] not in ("stream", "located") or s["status"] not in ("ingested", "available", "stalled"):
            continue
        flat = g.pack(g.simulate(s, awake, mood))
        if flat and shift >= 0:
            flat[0] += shift
            series[s["id"]] = flat
    series.update({k: v["series"] for k, v in real["sources"].items() if k in done})

    p = real["people"]
    people = dict(sample=False, resolution=p["resolution"], start=p["start"], channels=[c for c in p["channels"] if c in done],
                  people=p["people"])
    write = lambda name, d: (folder / name).write_text(json.dumps(d, separators=(",", ":"), ensure_ascii=False))
    build_sources.dump(doc, folder / "sources.json")   # one source per line, as build_sources writes it
    write("activity.json", dict(sample=False, start=start.isoformat(), days=days, series=series))
    write("people.json", people)
    print(f"{len(done)} real sources, {len(series) - len(done)} sample series, {len(people['people'])} people by alias")


if __name__ == "__main__":
    main()
