#!/usr/bin/env python3
"""Build the data map's source list from the full inventory.

  python3 data/tools/build_sources.py          public: writes data/sources.json, with restricted sources folded into
                                               generic tiles, then fails if a restricted name is in any public file
  python3 data/tools/build_sources.py --full   private: writes a complete copy of the page to data/private/site/
  python3 data/tools/build_sources.py --check  only look for leaks

The full inventory, data/private/sources.full.json, is gitignored. Nothing this script prints names a restricted source.
"""
import collections, json, re, shutil, subprocess, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
DATA = HERE.parent
PRIVATE = DATA / "private"
FULL = PRIVATE / "sources.full.json"


def dump(doc, path):
    """JSON with one source per line, so diffs stay readable."""
    head = {k: v for k, v in doc.items() if k != "sources"}
    rows = ",\n".join("  " + json.dumps(s, ensure_ascii=False) for s in doc["sources"])
    path.write_text(json.dumps(head, indent=1, ensure_ascii=False)[:-2] + ',\n "sources": [\n' + rows + "\n ]\n}\n")


def rough(n):
    """One significant figure. Grouped counts are estimates of estimates."""
    return int(float(f"{n:.0e}")) if n else n


# The only fields a public source may carry. Anything else in the full inventory (private notes, triage routes) stays
# private. merge_real.py adds data and updated; group tiles add members.
PUBLIC = ("id", "name", "category", "shape", "status", "count", "countReal", "unit", "range", "rangeReal", "sensitivity",
          "about", "links")
PUBLISHED = set(PUBLIC) | {"data", "updated", "members"}


def public(full):
    groups, out, home = full["groups"], [], {}
    members = collections.defaultdict(list)
    for s in full["sources"]:
        if s["sensitivity"] == "restricted":
            members[s["group"]].append(s)
            home[s["id"]] = "g-" + s["group"]
        else:
            home[s["id"]] = s["id"]
    links, seen = collections.defaultdict(list), set()
    for s in full["sources"]:
        for l in s["links"]:
            a, b = home[s["id"]], home[l["id"]]
            key = tuple(sorted((a, b)))
            if a == b or key in seen:
                continue
            seen.add(key)
            link = {"id": b, "kind": l["kind"]}
            if not (a.startswith("g-") or b.startswith("g-")):   # a reason could name a hidden source
                link["why"] = l["why"]
            if l.get("unsure"):
                link["unsure"] = True
            links[a].append(link)
    for s in full["sources"]:
        if s["sensitivity"] == "restricted":
            continue
        e = {k: v for k, v in s.items() if k in PUBLIC}
        e["name"], e["links"] = s.get("publicName", s["name"]), links[s["id"]]
        out.append(e)
    for g, ms in members.items():
        shapes = {m["shape"] for m in ms}
        out.append({
            "id": "g-" + g, "name": groups[g]["name"], "members": len(ms), "category": groups[g]["category"],
            "shape": next(k for k in ("stream", "located", "documents", "account") if k in shapes),
            "status": collections.Counter(m["status"] for m in ms).most_common(1)[0][0],
            "count": rough(sum(m["count"] or 0 for m in ms)), "countReal": False, "unit": "records",
            "range": None, "rangeReal": False, "sensitivity": "restricted",
            "about": "Names are hidden on the public page.", "links": links["g-" + g]})
    out.sort(key=lambda e: e["category"])
    return {"version": full["version"], "sample": True,
            "note": "Public copy. Restricted sources are folded into generic tiles. Made by tools/build_sources.py.",
            "categories": full["categories"], "sources": out}


def complete(full):
    doc = {k: v for k, v in full.items() if k != "groups"}
    doc["sample"] = True
    return doc


def banned(full, restricted_only=False):
    """Words that must not appear in public files. With restricted_only, only restricted sources' names count: the
    names a public tile swaps for a publicName (a person, say) may appear in people.json as an approved label."""
    words = set()
    for s in full["sources"]:
        if s["sensitivity"] == "restricted":
            words.add(s["name"])
            words.update(w for w in re.split(r" and |[()]", s["name"]) if len(w.strip()) > 1)
            words.add('"' + s["id"] + '"')
        elif "publicName" in s and not restricted_only:
            words.add(s["name"])
    return {w.strip() for w in words}


def check(full):
    """Look for restricted names in every file here that git would publish."""
    files = subprocess.run(["git", "-C", str(DATA), "ls-files", "-co", "--exclude-standard", "."],
                           capture_output=True, text=True, check=True).stdout.split("\n")
    bad = 0
    for f in filter(None, files):
        if f.startswith("vendor/") or not (DATA / f).exists():
            continue
        text = (DATA / f).read_text(errors="ignore")
        hits = sum(1 for w in banned(full, restricted_only=f == "people.json") if re.search(r"(?<!\w)" + re.escape(w) + r"(?!\w)", text))
        if hits:
            bad += hits
            print(f"LEAK: {hits} restricted name(s) in {f}", file=sys.stderr)
    pub = DATA / "sources.json"
    if pub.exists():   # only allowed fields, so a private note added to the inventory can't ride along
        extra = sorted({k for e in json.loads(pub.read_text())["sources"] for k in e} - PUBLISHED)
        if extra:
            bad += 1
            print(f"LEAK: sources.json carries private fields {extra}", file=sys.stderr)
    if bad:
        sys.exit(1)
    print("leak check passed")


def main():
    if not FULL.exists():
        sys.exit("No full inventory on this machine. data/sources.json is already the public copy.")
    full = json.loads(FULL.read_text())
    if "--check" in sys.argv:
        return check(full)
    if "--full" in sys.argv:
        site = PRIVATE / "site"
        shutil.copytree(DATA, site, dirs_exist_ok=True,
                        ignore=shutil.ignore_patterns("private", "tools", "__pycache__", ".*"))
        dump(complete(full), site / "sources.json")
        subprocess.run([sys.executable, str(HERE / "generate_sample.py"), str(site)], check=True)
        print(f"full version (never publish): {site}\n  python3 -m http.server 8788 --bind 127.0.0.1 -d {site}")
        return
    doc = public(full)
    dump(doc, DATA / "sources.json")
    print(len(doc["sources"]), "tiles,", sum(len(s["links"]) for s in doc["sources"]), "links")
    check(full)


if __name__ == "__main__":
    main()
