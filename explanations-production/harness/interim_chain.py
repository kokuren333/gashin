#!/usr/bin/env python3
"""Batch chaining for the interim explanation pipeline (2026-12-11).

The interim orchestrator runs one batch (ONLY_CONCEPTS + FINISH_KB) and
exits with ALL DONE; nothing restarted it, so production idled while
quota remained. This wrapper loops batches until the Gemini weekly
reserve is hit or no clustered concepts remain:

- quota check via `agy usage` before every batch
- weekly remaining <= WEEKLY_RESERVE_PCT (default 10) -> stop, keep reserve
- five-hour remaining <= 5 -> sleep until the frame reset (+60s), capped
- next batch = top BATCH_CONCEPTS (default 10) concepts by unpublished
  question count whose knowledge file does not exist yet, across all
  clustered fields; FINISH_KB=1 also finishes KB-done leftovers
  (no Hydrogen consumption)
- a batch that produces no new KB and no new explanations twice in a
  row stops the chain (avoid burning quota on a stuck state)
- lock file prevents double-running

Gate, scope caps and provenance live in interim_orchestrator.py and are
unchanged. Research routing is RESEARCH_MODEL from the environment
(default auto). With RESEARCH_MODEL=haiku (2026-12-11 09:30 JST switch:
Gemini weekly fell 25%->5% in 22 min of Hydrogen batch 1, breaching the
10% reserve) the Gemini quota gate is skipped entirely so the remaining
reserve is preserved untouched until the 12/13 21:39 JST refresh, and
research runs on the Claude frame (Haiku tuning + strengthened Opus
preaudit in the orchestrator). FIRST_CONCEPTS optionally pins the first
batch (used to finish batch 1's concepts under the new route).
"""
import glob
import json
import os
import re
import subprocess
import sys
import time
from datetime import datetime, timezone

ROOT = os.environ.get("GASHIN_EXPLAIN_ROOT", os.path.expanduser("~/gashin-explain-prod"))
HARNESS = os.path.join(ROOT, "harness", "interim_orchestrator.py")
LOG = os.path.join(ROOT, "interim-chain.log")
LOCK = os.path.join(ROOT, ".interim-chain.lock")
BATCH_CONCEPTS = int(os.environ.get("BATCH_CONCEPTS", "10"))
WEEKLY_RESERVE_PCT = float(os.environ.get("WEEKLY_RESERVE_PCT", "10"))
FIVE_HOUR_MIN_PCT = float(os.environ.get("FIVE_HOUR_MIN_PCT", "5"))
MAX_SLEEP = int(os.environ.get("CHAIN_MAX_SLEEP", str(6 * 3600)))
RESEARCH_MODEL = os.environ.get("RESEARCH_MODEL", "auto")
FIRST_CONCEPTS = [c for c in os.environ.get("FIRST_CONCEPTS", "").split(",") if c]


def log(msg):
    line = f"[{datetime.now(timezone.utc).isoformat(timespec='seconds')}] CHAIN {msg}"
    print(line, flush=True)
    with open(LOG, "a", encoding="utf-8") as f:
        f.write(line + "\n")


def agy_usage():
    """Return {'gemini_weekly': (pct, reset_epoch), 'gemini_5h': (...)} or None."""
    env = dict(os.environ)
    env["PATH"] = os.path.expanduser("~/.local/bin") + ":" + env.get("PATH", "")
    try:
        out = subprocess.run(["agy", "usage"], capture_output=True, text=True,
                             timeout=120, env=env).stdout
    except Exception as e:
        log(f"agy usage failed: {e}")
        return None
    res = {}
    for line in out.splitlines():
        parts = line.split("\t")
        if len(parts) < 4 or not parts[0].startswith("Gemini"):
            continue
        pct = float(parts[2].rstrip("%"))
        reset = datetime.fromisoformat(parts[3].replace("Z", "+00:00")).timestamp()
        if "Weekly" in parts[1]:
            res["gemini_weekly"] = (pct, reset)
        elif "Five Hour" in parts[1]:
            res["gemini_5h"] = (pct, reset)
    return res or None


def counts():
    kb = len(glob.glob(f"{ROOT}/output/medical/knowledge/*.json"))
    expl = len(glob.glob(f"{ROOT}/output/explanations/medical/*/*.json"))
    return kb, expl


def next_batch():
    # Muse research lane claims (2026-12-11): concepts claimed by Muse
    # subagents are researched off-chain; skip them here to avoid overlap.
    claimed = set()
    try:
        with open(os.path.join(ROOT, "muse-claims.json"), encoding="utf-8") as f:
            claimed = set(json.load(f).get("concepts", []))
    except Exception:
        pass
    kb = claimed | {os.path.basename(p)[:-5]
          for p in glob.glob(f"{ROOT}/output/medical/knowledge/*.json")}
    done = {os.path.basename(p)[:-5]
            for p in glob.glob(f"{ROOT}/output/explanations/medical/*/*.json")}
    rows = []
    for p in sorted(glob.glob(f"{ROOT}/output/medical/concepts/*.json")):
        with open(p, encoding="utf-8") as f:
            d = json.load(f)
        for c in (d if isinstance(d, list) else d.get("concepts", [])):
            if c["conceptId"] in kb:
                continue
            todo = [q for q in c.get("questionIds", []) if q not in done]
            if todo:
                rows.append((len(todo), os.path.basename(p)[:-5], c["conceptId"]))
    rows.sort(key=lambda r: (-r[0], r[1], r[2]))
    return rows[:BATCH_CONCEPTS], len(rows)


def run_batch(concepts):
    env = dict(os.environ)
    env.update({
        "ONLY_CONCEPTS": ",".join(c for _, _, c in concepts),
        "FINISH_KB": "1",
        "RESEARCH_MODEL": RESEARCH_MODEL,
        "LUNA_PAR": "10",          # Hydrogen research
        "CLAUDE_PAR": "32",        # Sonnet writing
        "SOL_PAR": "16",           # Opus preaudit/review
        "GLOBAL_PAR": "64",
        "CLAUDE_FRAME_PAR": "48",
        "HAIKU_PAR": os.environ.get("HAIKU_PAR", "10"),
    })
    log_path = os.path.join(ROOT, "interim.log")
    with open(log_path, "a", encoding="utf-8") as lf:
        lf.write(f"\n=== CHAIN BATCH {datetime.now(timezone.utc).isoformat()} "
                 f"concepts={[c for _, _, c in concepts]} ===\n")
        lf.flush()
        rc = subprocess.run([sys.executable, HARNESS], env=env,
                            stdout=lf, stderr=subprocess.STDOUT).returncode
    return rc


def main():
    if os.path.exists(LOCK):
        try:
            pid = int(open(LOCK).read().strip())
            os.kill(pid, 0)
            log(f"already running pid={pid}, exit")
            return
        except Exception:
            pass
    with open(LOCK, "w") as f:
        f.write(str(os.getpid()))
    try:
        stalls = 0
        batch_no = 0
        while True:
            if RESEARCH_MODEL == "haiku":
                # Claude-frame research: never touch the Gemini reserve.
                log("research=haiku, gemini quota gate skipped (reserve preserved)")
            else:
                usage = agy_usage()
                if usage is None:
                    log("quota unknown, backoff 600s")
                    time.sleep(600)
                    continue
                weekly, weekly_reset = usage.get("gemini_weekly", (100.0, 0))
                five_h, five_reset = usage.get("gemini_5h", (100.0, 0))
                log(f"quota gemini weekly={weekly}% 5h={five_h}%")
                if weekly <= WEEKLY_RESERVE_PCT:
                    log(f"weekly reserve reached ({weekly}% <= {WEEKLY_RESERVE_PCT}%), stop chain")
                    break
                if five_h <= FIVE_HOUR_MIN_PCT:
                    wait = min(max(int(five_reset - time.time()) + 60, 300), MAX_SLEEP)
                    log(f"5h frame low ({five_h}%), sleep {wait}s until reset")
                    time.sleep(wait)
                    continue
            if batch_no == 0 and FIRST_CONCEPTS:
                concepts = [(0, "first", c) for c in FIRST_CONCEPTS]
                remaining = -1
            else:
                concepts, remaining = next_batch()
            if not concepts:
                log("no clustered concepts left, stop chain")
                break
            batch_no += 1
            kb0, expl0 = counts()
            log(f"batch {batch_no}: {[(f, c, n) for n, f, c in concepts]} "
                f"questions={sum(n for n, _, _ in concepts)} remaining_concepts={remaining} "
                f"kb={kb0} expl={expl0}")
            rc = run_batch(concepts)
            kb1, expl1 = counts()
            log(f"batch {batch_no} done rc={rc} kb {kb0}->{kb1} expl {expl0}->{expl1}")
            if kb1 == kb0 and expl1 == expl0:
                stalls += 1
                log(f"no progress (stall {stalls}/2), backoff 900s")
                if stalls >= 2:
                    log("stuck state, stop chain")
                    break
                time.sleep(900)
            else:
                stalls = 0
    finally:
        try:
            os.remove(LOCK)
        except OSError:
            pass
    log("chain finished")


if __name__ == "__main__":
    main()
