#!/usr/bin/env python3
"""Build the self-contained medical explanation-production input package.

The package intentionally contains no figure binaries: ai-server already has
~/gashin-reader/corpus/assets/medical (34,348 files, measured 2026-12-10).
Figure paths in questions.json are relative to that corpus root.
"""
import glob
import json
import os
import tarfile

BASE = os.environ.get("GASHIN_BASE", ".")
OUT = "/tmp/gashin-explain-input"
ASSET_ROOT = os.environ.get("GASHIN_ASSET_ROOT", "corpus")


def load(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def dump(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)


def block_text(blocks):
    out = []
    for b in blocks or []:
        t = b.get("type")
        if t == "paragraph":
            out.append(b.get("text", ""))
        elif t == "list":
            out.extend(("・" + x) for x in b.get("items", []))
        elif t == "table":
            rows = []
            if b.get("header"):
                rows.append(" | ".join(map(str, b["header"])))
            for row in b.get("rows", []):
                rows.append(" | ".join(map(str, row)))
            out.append("[表]\n" + "\n".join(rows))
        elif t == "figure":
            out.append(f"[図 {b.get('assetKey','')}]")
        elif t == "answerGrid":
            out.append(f"[数値解答欄 format={b.get('format')} unit={b.get('unit','')}]")
        elif t == "reference":
            out.append("[共有症例文は別掲]")
        else:
            out.append(f"[{t}]")
    return "\n".join(x for x in out if x)


join_cache = {}


def resolve_figure(q, b):
    parts = (b.get("assetKey") or "").split("/")
    blk = parts[2] if len(parts) > 2 else q["block"]
    kind = "inline" if len(parts) > 3 and parts[3] == "inline" else "booklet"
    status = b.get("linkStatus")
    files = b.get("assetFiles")
    if not status or not files:
        key = (q["session"], kind, blk)
        if key not in join_cache:
            p = f"{BASE}/corpus/assets/medical/{q['session']}/{kind}-{blk}/join-map.json"
            join_cache[key] = load(p) if os.path.exists(p) else None
        jm = join_cache[key]
        entry = None
        if jm:
            entries = jm if isinstance(jm, list) else (jm.get("entries") or jm.get("figures") or jm.get("assets") or jm.get("map"))
            if isinstance(entries, list):
                entry = next((e for e in entries if e.get("assetKey") == b.get("assetKey")), None)
            elif isinstance(entries, dict):
                entry = entries.get(b.get("assetKey"))
        if entry:
            js = entry.get("linkStatus") or entry.get("status")
            status = status or ("officially_withheld" if js == "withheld" else js)
            files = files or entry.get("assetFiles") or entry.get("files") or ([entry["file"]] if entry.get("file") else None)
    paths = []
    if status == "resolved":
        for f in files or []:
            s = str(f).replace("\\", "/")
            if "/" in s:
                i = s.rfind("assets/")
                rel = s[i:] if i >= 0 else s
            else:
                rel = f"assets/medical/{q['session']}/{kind}-{blk}/{f}"
            # Prefer the printed-appearance sibling when present (figure policy).
            stem, ext = os.path.splitext(rel)
            print_rel = stem + "-print" + ext
            if not rel.endswith("-print" + ext) and os.path.exists(f"{BASE}/corpus/{print_rel}"):
                rel = print_rel
            paths.append(f"{ASSET_ROOT}/{rel}")
    return {"assetKey": b.get("assetKey"), "status": status or "unresolved", "paths": paths}


def build_stimuli(questions):
    groups = {}
    for q in questions:
        if q.get("stimulusId"):
            groups.setdefault(q["stimulusId"], []).append(q)
    stimuli = {}
    for sid, raw in groups.items():
        qs = sorted(raw, key=lambda x: x["number"])
        has_ref = lambda q: any(b.get("type") == "reference" and b.get("stimulusId") == sid for b in q.get("content", []))
        non_ref = [q for q in qs if not has_ref(q)]
        if len(non_ref) == 1:
            head, layout = non_ref[0], "reference"
        elif len(non_ref) == len(qs):
            head, layout = qs[0], "inline"
        else:
            continue
        last_para = max((i for i, b in enumerate(head["content"]) if b.get("type") == "paragraph"), default=-1)
        blocks = [b for i, b in enumerate(head["content"]) if i != last_para]
        stimuli[sid] = {
            "id": sid, "layout": layout, "headQuestionId": head["id"],
            "text": block_text(blocks),
            "figures": [resolve_figure(head, b) for b in blocks if b.get("type") == "figure"],
            "appliesTo": [q["id"] for q in qs],
        }
    return stimuli


def main():
    os.makedirs(OUT, exist_ok=True)
    questions = []
    for session in range(111, 121):
        path = glob.glob(f"{BASE}/corpus/parsed/medical/{session}/all-*.json")[0]
        qs = load(path)["questions"]
        stimuli = build_stimuli(qs)
        for q in qs:
            figs = []
            for b in q.get("content", []):
                if b.get("type") == "figure":
                    figs.append(resolve_figure(q, b))
            for o in q.get("options", []):
                for b in o.get("blocks", []):
                    if b.get("type") == "figure":
                        figs.append(resolve_figure(q, b))
            stim = stimuli.get(q.get("stimulusId"))
            # Inline continuations need the head stimulus; reference followers always do.
            stim_text = ""
            if stim and q["id"] != stim["headQuestionId"]:
                if stim["layout"] == "reference" or not block_text(q["content"]).startswith(stim["text"].split("\n")[0][:40]):
                    stim_text = stim["text"]
                    figs = stim["figures"] + figs
            # Dedupe figure paths while preserving order.
            seen = set(); uniq_figs = []
            for f in figs:
                key = (f["assetKey"], tuple(f["paths"]))
                if key not in seen:
                    seen.add(key); uniq_figs.append(f)
            questions.append({
                "id": q["id"], "session": session, "block": q["block"], "number": q["number"],
                "stimulusId": q.get("stimulusId"), "stimulusText": stim_text,
                "text": block_text(q.get("content", [])),
                "options": [{"label": o["label"], "text": block_text(o.get("blocks", []))} for o in q.get("options", [])],
                "response": q.get("response"), "grading": q.get("grading"),
                "figures": uniq_figs,
                "printNotes": q.get("printNotes") or [],
            })
    existing = sorted(os.path.basename(p)[:-5] for p in glob.glob(f"{BASE}/explanations/medical/120/*.json"))
    curriculum = load(f"{BASE}/curricula/medical.json")
    fields = []
    for part in curriculum["parts"]:
        for ch in part["chapters"]:
            fields.append({
                "fieldId": ch["id"], "part": part["part"], "partId": part["partId"],
                "code": ch.get("code"), "name": ch["name"],
                "majorItems": [{
                    "id": m["id"], "name": m["name"],
                    "midItems": [{"id": x["id"], "name": x["name"],
                                  "smallItems": [s["name"] for s in x.get("smallItems", [])]}
                                 for x in m.get("midItems", [])],
                } for m in ch["majorItems"]],
            })
    dump(f"{OUT}/questions.json", questions)
    dump(f"{OUT}/fields.json", fields)
    dump(f"{OUT}/existing-explanations.json", existing)
    # Seed knowledge/concepts from the two pilots. Renamed by conceptId; the
    # orchestrator extends questionIds when a concept is reused.
    seed = {}
    for pattern in [f"{BASE}/poc-digestive/knowledge/*.json", f"{BASE}/ab-experiment/shared/knowledge/*.json"]:
        for p in glob.glob(pattern):
            d = load(p); seed[d["conceptId"]] = d
    # B-group audited/repaired versions win over shared versions.
    for p in glob.glob(f"{BASE}/ab-experiment/groupB/knowledge/*.json"):
        d = load(p); seed[d["conceptId"]] = d
    dump(f"{OUT}/seed-knowledge.json", seed)
    meta = {
        "qualification": "medical", "sessions": [111, 120], "questionCount": len(questions),
        "existingExplanationCount": len(existing), "fieldCount": len(fields),
        "seedKnowledgeCount": len(seed),
        "figureQuestions": sum(1 for q in questions if q["figures"]),
        "resolvedFigureQuestions": sum(1 for q in questions if q["figures"] and all(f["paths"] for f in q["figures"])),
        "unresolvedFigureQuestions": [q["id"] for q in questions if q["figures"] and any(not f["paths"] for f in q["figures"])],
        "gradingTypes": {t: sum(1 for q in questions if q["grading"].get("type") == t)
                         for t in sorted({q["grading"].get("type") for q in questions})},
    }
    dump(f"{OUT}/meta.json", meta)
    print(json.dumps(meta, ensure_ascii=False, indent=1))
    with tarfile.open("/tmp/gashin-explain-input.tgz", "w:gz") as tar:
        tar.add(OUT, arcname="input")
    print("tarball", os.path.getsize("/tmp/gashin-explain-input.tgz"))


if __name__ == "__main__":
    main()
