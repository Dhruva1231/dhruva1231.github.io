#!/usr/bin/env python3
"""Make the data map's sample activity. Everything here is invented: no real messages, history or people are read.

  python3 data/tools/generate_sample.py [folder]     reads sources.json, writes activity.json and people.json

To switch to real data, write the same two files from real aggregates and set "sample" to false in all three files.

Format: activity.json  {"sample", "start": "YYYY-MM-DD", "days": N, "series": {source id: hours}}
        people.json    {"sample", "channels": [source id], "people": [{"id", "name", "group", "series": {source id: hours}}]}
An hours list is [gap, count, gap, count, ...], where gap is how many hours after the previous entry (the first gap counts
from midnight on the start day). Hours with nothing in them are left out. A person's hours are part of the source's hours.
"""
import json, random, sys
from datetime import date, timedelta
from pathlib import Path

SEED = 20261211
START, DAYS = date(2025, 12, 11), 365
rng = random.Random(SEED)

# hour of day weights, midnight first
CURVES = {
    "social":  [7, 5, 3, 1, .5, .3, .3, .5, 1, 2, 3, 4, 5, 5, 4, 4, 5, 6, 7, 8, 9, 10, 10, 9],
    "mail":    [1, .6, .4, .2, .2, .3, .6, 2, 6, 9, 10, 9, 8, 8, 9, 8, 7, 5, 3, 3, 3, 3, 2, 2],
    "build":   [8, 6, 4, 2, 1, .4, .3, .4, .8, 2, 4, 5, 5, 6, 7, 7, 6, 5, 4, 5, 7, 9, 10, 10],
    "browse":  [7, 5, 3, 1, .5, .3, .3, 1, 2, 4, 6, 7, 6, 7, 7, 7, 7, 6, 6, 7, 8, 9, 9, 8],
    "outside": [2, 1, .5, .2, .2, .2, .4, 1, 3, 4, 5, 7, 9, 8, 7, 7, 8, 9, 9, 8, 6, 5, 4, 3],
    "plan":    [2, 1, .5, .2, .2, .2, .5, 2, 5, 9, 10, 9, 8, 9, 9, 8, 7, 5, 4, 4, 4, 4, 4, 3],
    "study":   [6, 4, 2, .5, .2, .1, .1, .3, 1, 3, 5, 5, 4, 5, 6, 6, 5, 4, 4, 6, 9, 10, 10, 9],
    "spend":   [1, .6, .3, .1, .1, .1, .2, 1, 3, 4, 5, 8, 10, 7, 5, 5, 6, 8, 10, 8, 5, 4, 3, 2],
    "body":    [.4, .2, .1, .1, .1, .2, .6, 2, 4, 5, 5, 5, 5, 5, 5, 6, 7, 8, 7, 5, 3, 2, 1, .6],
    "fun":     [9, 7, 4, 2, .8, .3, .3, .4, .8, 1.5, 2, 3, 4, 4, 4, 4, 5, 5, 6, 8, 9, 10, 10, 10],
}
# category number: curve, Monday to Sunday weights, (term, finals, break, summer) weights
RHYTHM = {
    1:  ("social",  [1, 1, 1, 1.05, 1.2, 1.25, 1.1], (1, .8, 1.15, 1.05)),
    2:  ("mail",    [1.2, 1.2, 1.15, 1.1, .9, .35, .4], (1.1, 1, .45, .6)),
    3:  ("build",   [1, 1.1, 1.1, 1, .8, .7, 1], (1.1, 1.4, .5, .9)),
    4:  ("browse",  [1.1, 1.1, 1.1, 1.05, .9, .75, .95], (1.1, 1.3, .7, .75)),
    5:  ("outside", [.7, .7, .75, .85, 1.2, 1.7, 1.3], (.9, .4, 1.7, 1.2)),
    6:  ("plan",    [1.3, 1.2, 1.1, 1, .8, .4, .8], (1.1, 1.1, .4, .7)),
    7:  ("study",   [1.1, 1.15, 1.1, 1, .55, .35, .85], (1.1, 1.9, .02, .12)),
    8:  ("build",   [1.1, 1.15, 1.1, 1.1, .9, .45, .5], (.85, .4, .7, 1.4)),
    9:  ("spend",   [.9, .9, .9, 1, 1.3, 1.3, .9], (1, .8, 1.2, 1)),
    10: ("body",    [1.1, 1, 1.1, 1, .8, 1.1, .9], (1.1, .5, .8, 1.1)),
    11: ("spend",   [.9, .9, .9, 1, 1.3, 1.3, 1.1], (1, .9, 1.2, .9)),
    12: ("fun",     [.9, .9, .9, 1, 1.2, 1.35, 1.2], (.9, .6, 1.5, 1.3)),
    13: ("build",   [1, 1, 1, 1, .9, .7, 1], (1, 1, .6, 1)),
    14: ("social",  [1] * 7, (1, 1, 1, 1)),
}
NEVER_SLEEPS = {"iphone-health", "biome", "google-activity"}   # a little background activity overnight


def season(d):
    """0 term, 1 finals, 2 break, 3 summer. A made-up college calendar."""
    md = (d.month, d.day)
    if md >= (12, 19) or md < (1, 20) or (3, 22) <= md <= (3, 29) or (11, 25) <= md <= (11, 29): return 2
    if (5, 7) <= md <= (5, 15) or (12, 5) <= md <= (12, 18): return 1
    if (5, 16) <= md <= (8, 25): return 3
    return 0


def awake_hours():
    """How awake each hour is, 0 to 1. One sleep schedule shared by every source."""
    awake = [0.0] * (DAYS * 24)
    for day in range(-1, DAYS):
        d = START + timedelta(days=day)
        s, weekend = season(d), d.weekday() in (4, 5)
        wake = rng.gauss({0: 9, 1: 9.5, 2: 10.5, 3: 9.5}[s] + (1 if d.weekday() >= 5 else 0), .9)
        bed = rng.gauss({0: 25.6, 1: 27, 2: 26.6, 3: 25.8}[s] + (1 if weekend else 0), .9)
        if rng.random() < (.12 if s == 1 else .015): bed = 30   # an all nighter
        for h in range(int(wake), int(bed) + 1):
            i = day * 24 + h
            if 0 <= i < len(awake):
                awake[i] = max(awake[i], min(1, h + 1 - wake, bed - h, 1))
    return awake


def poisson(mean):
    if mean > 40: return max(0, round(rng.gauss(mean, mean ** .5)))
    n, p, stop = 0, rng.random(), 2.718281828459045 ** -mean
    while p > stop:
        n += 1
        p *= rng.random()
    return n


def month_day(text, end=False):
    """'2026-10' or '2026-10-07' as an hour offset from START."""
    parts = [int(x) for x in text.split("-")]
    if len(parts) == 3: d = date(*parts)
    elif end: return DAYS * 24      # an open month means still going
    else: d = date(parts[0], parts[1], 1)
    return min(max((d - START).days * 24, 0), DAYS * 24)


def simulate(src, awake, mood):
    curve, week, seasons = RHYTHM[src["category"]]
    lo, hi = (month_day(src["range"][0]), month_day(src["range"][1], True)) if src.get("range") else (0, DAYS * 24)
    years = max(.3, 2026.95 - float(src["range"][0][:4])) if src.get("range") else 3
    per_day = min(max((src["count"] or 100) / (years * 365), .12), 150)
    floor = .03 if src["id"] in NEVER_SLEEPS else 0
    weights = []
    for i in range(lo, hi):
        d = START + timedelta(days=i // 24)
        w = CURVES[curve][i % 24] * week[d.weekday()] * seasons[season(d)] * mood[i // 24]
        weights.append(w * (floor + awake[i]) * rng.gammavariate(1.6, 1 / 1.6))
    scale = per_day * (hi - lo) / 24 / (sum(weights) or 1)
    out = [0] * (DAYS * 24)
    for i, w in zip(range(lo, hi), weights):
        out[i] = poisson(w * scale)
    return out


def pack(hours):
    flat, last = [], 0
    for i, n in enumerate(hours):
        if n:
            flat += [i - last, n]
            last = i
    return flat


# made-up people. Any match with a real person is an accident.
NAMES = """Wren Okafor, Milo Castellane, Juniper Hale, Tobias Lindqvist, Anika Varga, Desmond Achterberg, Soraya Flint,
Caspian Moreau, Imogen Takeda, Felix Abernathy, Zadie Kowalczyk, Omar Lindgren, Beatrix Nakamura, Rafael Stroud, Linnea Park,
Jasper Quill, Noor Halloran, Theo Marchetti, Odessa Vance, Kenji Barlow, Marisol Penn, Hugo Winterbourne, Tamsin Adeyemi,
Elio Frost, Greta Sandoval, Silas Byrne, Yuki Thorne, Paloma Reyes, August Kimball, Cleo Rasmussen"""
CHANNELS = ["imessage", "calls", "instagram-dms", "discord", "slack", "gmail-berkeley"]
NAMED = {"gmail-berkeley": .3, "slack": .6}    # share of a channel that is from these people (the rest is groups and noise)
MIX = {   # how each kind of person splits across the channels above
    "Close friend": [10, 8, 7, 4, 0, 0], "Hometown": [5, 3, 6, 4, 0, 0], "Class": [3, 0, 2, 4, 1, 6],
    "Club": [3, 1, 3, 1, 8, 2], "Work": [4, 5, 0, 1, 9, 6],
}


def make_people(series):
    names = [" ".join(n.split()) for n in NAMES.split(",")]
    kinds = ["Close friend"] * 6 + ["Hometown"] * 7 + ["Class"] * 8 + ["Club"] * 5 + ["Work"] * 4
    rng.shuffle(kinds)
    people = []
    for i, (name, kind) in enumerate(zip(names, kinds)):
        close = (2.2 if kind == "Close friend" else 1) * rng.lognormvariate(0, .7)
        first = rng.choice([0, 0, 0, rng.randrange(DAYS // 2)])
        last = rng.choice([DAYS, DAYS, DAYS, rng.randrange(DAYS // 2, DAYS)])
        mix = [m * rng.choice([1, 1, .6, .25 if m < 8 else 1, 0 if m < 5 else .8]) for m in MIX[kind]]
        week = [rng.gammavariate(.9, 1) for _ in range(DAYS // 7 + 1)]
        people.append(dict(id=f"p{i + 1:02}", name=name, group=kind, close=close, span=(first, last), mix=mix, week=week, series={}))
    channels = [c for c in CHANNELS if c in series]
    for ch in channels:
        k = CHANNELS.index(ch)
        tally = {p["id"]: [0] * (DAYS * 24) for p in people}
        for i, n in enumerate(series[ch]):
            if not n: continue
            day = i // 24
            w = [p["close"] * p["mix"][k] * p["week"][day // 7] if p["span"][0] <= day < p["span"][1] else 0 for p in people]
            if not sum(w): continue
            for p in rng.choices(people, w, k=sum(rng.random() < NAMED.get(ch, .85) for _ in range(n))):
                tally[p["id"]][i] += 1
        for p in people:
            if any(tally[p["id"]]): p["series"][ch] = pack(tally[p["id"]])
    return channels, [{k: p[k] for k in ("id", "name", "group", "series")} for p in people]


def main():
    folder = Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent
    sources = json.loads((folder / "sources.json").read_text())["sources"]
    awake = awake_hours()
    mood, m = [], 0
    for _ in range(DAYS):
        m = .7 * m + rng.gauss(0, .22)
        mood.append(2.718281828459045 ** m)
    series = {s["id"]: simulate(s, awake, mood) for s in sources
              if s["shape"] in ("stream", "located") and s["status"] in ("ingested", "available", "stalled")}
    channels, people = make_people(series)
    write = lambda name, doc: (folder / name).write_text(json.dumps(doc, separators=(",", ":"), ensure_ascii=False))
    write("activity.json", dict(sample=True, start=START.isoformat(), days=DAYS, series={k: pack(v) for k, v in series.items()}))
    write("people.json", dict(sample=True, channels=channels, people=people))
    print(len(series), "sample series,", len(people), "made-up people,", sum(map(sum, series.values())), "events")


if __name__ == "__main__":
    main()
