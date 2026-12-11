#!/usr/bin/env python3
"""臥薪嘗胆 explanation production orchestrator (B pipeline).

Runs on ai-server. Resumable: every stage output is a JSON file; valid outputs
are skipped on restart. Concurrency is capped globally and per provider, with
a resource guard (load average / available RAM) and provider cooldowns on
rate-limit-looking failures.

Pipeline per field (all fields concurrent after classification):
  classify chapter (Luna) -> classify mid (Luna + Sol blind, Sonnet adjudication)
  -> concepts (Luna) -> research (Luna) -> preaudit (Sol) -> kbfix (Luna)
  -> write core (Sonnet) -> write free (Sonnet) -> [compress (Sonnet)]
  -> review (Sol) -> diff fix/review x<=2 -> targeted clearance if needed
  -> finalize + deterministic validation
Gate: unresolved S1 = 0 and unresolved S2a = 0.
"""
import asyncio
import collections
import hashlib
import json
import os
import re
import sys
import time
from datetime import datetime, timezone

ROOT = os.environ.get("GASHIN_EXPLAIN_ROOT", os.path.expanduser("~/gashin-explain-prod"))
INPUT = os.path.join(ROOT, "input")
WORK = os.path.join(ROOT, "work")
OUTPUT = os.path.join(ROOT, "output")
os.environ["PATH"] = os.path.expanduser("~/.local/bin") + ":" + os.environ.get("PATH", "")
os.environ["CLAUDE_CODE_PRINT_BG_WAIT_CEILING_MS"] = "0"

# INTERIM ROUTING (Ren 2026-12-11 07:16, Codex quota exhausted until 12/17):
#   kind "luna"   -> Gemini 4 Hydrogen High via agy (research / kbfix / clearance)
#   kind "sonnet" -> Claude Sonnet (writing)
#   kind "sol"    -> Claude Opus (preaudit / review)
# Kind names kept so cached stage outputs remain reusable.
# FALLBACK (Ren 2026-12-11 07:31): agy has NO GPT model (agy models lists
# Gemini + Claude only; --model gpt-6-luna is rejected), so on Gemini quota
# exhaustion (429 RESOURCE_EXHAUSTED) research hands over within agy to
# Claude Sonnet 5.5 High, which draws the separate, unused "Claude and GPT
# models" frame. Fallback lasts until the reset time named in the 429, then
# Hydrogen resumes. Actual model is recorded per stage in *.meta.json and
# stamped into knowledge-file / explanation provenance.
GLOBAL_PAR = int(os.environ.get("GLOBAL_PAR", "48"))
CODEX_PAR = int(os.environ.get("CODEX_PAR", "6"))
LUNA_PAR = int(os.environ.get("LUNA_PAR", "6"))
SOL_PAR = int(os.environ.get("SOL_PAR", "12"))
CLAUDE_PAR = int(os.environ.get("CLAUDE_PAR", "24"))
MODELS = {"luna": "gemini-4-hydrogen-high", "sol": "opus", "sonnet": "sonnet"}
LUNA_FALLBACK_MODEL = os.environ.get("AGY_FALLBACK_MODEL", "claude-sonnet-5-5-high")
luna_fallback_until = 0.0  # epoch; while > now, kind "luna" runs on fallback
gemini_reset_at = 0.0  # epoch when the Gemini frame that triggered fallback resets
# Measured 2026-12-11 07:33-07:38 JST: agy Claude/GPT frame burned weekly
# 100%->50% and 5h 100%->0% in ~6 min at parallel 10 Sonnet High research.
# It is a short bridge only; cap fallback parallelism hard.
sem_fallback = asyncio.Semaphore(int(os.environ.get("AGY_FALLBACK_PAR", "3")))
# HAIKU RESEARCH LANE (Ren 2026-12-11 08:08): Claude frame is the free one
# while Gemini is exhausted (reset 09:01 JST) and Codex is dead until 12/17.
# RESEARCH_MODEL=auto (default): haiku until GEMINI_RESET_EPOCH, then
# hydrogen. Explicit hydrogen|haiku|agy-sonnet overrides. Quality bar is
# NOT relaxed: gate S1=0/S2a=0 unchanged (Ren: 出力の質は保つ); Haiku KBs
# get extra deterministic validation + strengthened Opus preaudit below.
RESEARCH_MODEL = os.environ.get("RESEARCH_MODEL", "auto")
GEMINI_RESET_EPOCH = float(os.environ.get("GEMINI_RESET_EPOCH", "1796947260"))  # 2026-12-11 09:01 JST
HAIKU_PAR = int(os.environ.get("HAIKU_PAR", "10"))
CLAUDE_FRAME_PAR = int(os.environ.get("CLAUDE_FRAME_PAR", "48"))
sem_haiku = asyncio.Semaphore(HAIKU_PAR)
sem_claude_frame = asyncio.Semaphore(CLAUDE_FRAME_PAR)

def research_route():
    if RESEARCH_MODEL in ("hydrogen", "haiku", "agy-sonnet"):
        return RESEARCH_MODEL
    return "haiku" if time.time() < GEMINI_RESET_EPOCH else "hydrogen"
ONLY_CONCEPTS = set(filter(None, os.environ.get("ONLY_CONCEPTS", "").split(",")))
FINISH_KB = os.environ.get("FINISH_KB") == "1"

sem_global = asyncio.Semaphore(GLOBAL_PAR)
sem_codex = asyncio.Semaphore(CODEX_PAR)
sems = {"luna": asyncio.Semaphore(LUNA_PAR), "luna_fix": asyncio.Semaphore(LUNA_PAR),
        "luna_low": asyncio.Semaphore(4),
        "sol": asyncio.Semaphore(SOL_PAR), "sonnet": asyncio.Semaphore(CLAUDE_PAR)}
sem_luna_total = asyncio.Semaphore(LUNA_PAR)
cooldown_until = {"luna": 0.0, "sol": 0.0, "sonnet": 0.0}
stats = collections.Counter()
stats_lock = asyncio.Lock()


def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def log(msg):
    print(f"[{now()}] {msg}", flush=True)


def load_json(path):
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def dump_json(path, obj):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, indent=1)
    os.replace(tmp, path)


def parse_json_text(raw):
    raw = (raw or "").strip()
    raw = re.sub(r"^```(?:json)?\s*", "", raw)
    raw = re.sub(r"\s*```$", "", raw).strip()
    start = raw.find("{")
    if start < 0:
        start = raw.find("[")
    if start < 0:
        raise ValueError("no JSON object in output")
    obj, _ = json.JSONDecoder().raw_decode(raw[start:])
    return obj


def resource_ok():
    try:
        load1 = os.getloadavg()[0]
        meminfo = open("/proc/meminfo").read()
        avail_kb = int(re.search(r"MemAvailable:\s+(\d+)", meminfo).group(1))
        return load1 < 29 and avail_kb > 14 * 1024 * 1024, load1, avail_kb // 1048576
    except Exception:
        return True, -1, -1


async def bump(key, n=1):
    async with stats_lock:
        stats[key] += n


async def run_model(kind, prompt, out_path, images=None, timeout=900, validator=None, retries=3, priority="high", prompt_sensitive=False):
    """Run one model job with resume, retries, cooldowns. Returns parsed JSON."""
    global luna_fallback_until, gemini_reset_at
    if os.path.exists(out_path):
        try:
            obj = load_json(out_path)
            if prompt_sensitive:
                meta = load_json(out_path + ".meta.json")
                if meta.get("promptSha256") != hashlib.sha256(prompt.encode()).hexdigest():
                    raise ValueError("prompt changed")
            if validator is None or validator(obj) is True:
                await bump(f"{kind}_cached")
                return obj
        except Exception:
            pass
    prompt_path = out_path.replace("/out/", "/prompts/").rsplit(".", 1)[0] + ".txt"
    os.makedirs(os.path.dirname(prompt_path), exist_ok=True)
    os.makedirs(os.path.dirname(out_path), exist_ok=True)
    last_err = None
    attempt = 0
    retries_eff = retries
    while attempt < retries_eff:
        attempt += 1
        route = research_route() if kind == "luna" else None
        use_fallback = kind == "luna" and (route == "agy-sonnet" or
                        (route == "hydrogen" and time.time() < luna_fallback_until))
        use_haiku = kind == "luna" and route == "haiku"
        model = "haiku" if use_haiku else (LUNA_FALLBACK_MODEL if use_fallback else MODELS[kind])
        via_claude = kind in ("sonnet", "sol") or use_haiku
        p = prompt
        if attempt > 1 and not re.search(r"429|RESOURCE_EXHAUSTED|quota", last_err or "", re.I):
            p = prompt + f"\n\n【再試行{attempt}】前回出力は検証に失敗しました（{last_err}）。指定スキーマのJSONのみを正確に出力してください。\n"
        with open(prompt_path, "w", encoding="utf-8") as f:
            f.write(p)
        while True:
            ok, load1, avail = resource_ok()
            # Fallback model draws a different quota frame: no Gemini cooldown.
            wait_cd = 0 if (use_fallback or use_haiku) else cooldown_until[kind] - time.time()
            if ok and wait_cd <= 0:
                break
            await asyncio.sleep(min(30, max(5, wait_cd)))
        tier = ("luna_low" if priority == "low" else
                "luna_fix" if priority == "fix" else "luna") if kind == "luna" else kind
        # Acquire the provider tier before the global slot: otherwise thousands
        # of queued Luna tasks hold global slots while waiting for their tier
        # and starve Sol preaudit/review and Sonnet writing entirely.
        async with sems[tier], sem_global:
            if use_fallback:
                await sem_fallback.acquire()
            if use_haiku:
                await sem_haiku.acquire()
            if via_claude:
                await sem_claude_frame.acquire()
            if kind == "luna" and not use_haiku:
                await sem_luna_total.acquire()
            if kind == "sol" or (kind == "luna" and not use_haiku):
                await sem_codex.acquire()
            try:
                t0 = time.time()
                if via_claude:
                    cmd = ["claude", "-p", "--model", model,
                           "--dangerously-skip-permissions", "--output-format", "json"]
                else:  # luna kind = Hydrogen (or fallback) via agy; prompt as argv
                    cmd = ["agy", "--model", model,
                           "--dangerously-skip-permissions",
                           "--output-format", "json", "-p", p]
                proc = await asyncio.create_subprocess_exec(
                    *cmd, stdin=asyncio.subprocess.PIPE,
                    stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.PIPE,
                    cwd=ROOT)
                try:
                    stdout, stderr = await asyncio.wait_for(
                        proc.communicate(p.encode("utf-8") if via_claude else None),
                        timeout=timeout)
                except asyncio.TimeoutError:
                    proc.kill()
                    await proc.wait()
                    raise RuntimeError(f"timeout {timeout}s")
                wall = round(time.time() - t0, 1)
                err_text = stderr.decode("utf-8", "replace")
                if via_claude:
                    env = json.loads(stdout.decode("utf-8", "replace") or "{}")
                    raw = env.get("result") or ""
                    usage = env.get("usage") or {}
                    if env.get("is_error"):
                        raise RuntimeError(f"claude error: {raw[:300]} {err_text[:300]}")
                else:  # agy envelope
                    env = json.loads(stdout.decode("utf-8", "replace") or "{}")
                    raw = env.get("response") or ""
                    usage = env.get("usage") or {}
                    if env.get("status") not in ("SUCCESS", None) or not raw:
                        raise RuntimeError(f"agy status={env.get('status')} rc={proc.returncode}: {err_text[-300:]} {raw[:200]}")
                obj = parse_json_text(raw)
                if validator is not None:
                    verdict = validator(obj)
                    if verdict is not True:
                        raise ValueError(f"validation: {verdict}")
                dump_json(out_path, obj)
                dump_json(out_path + ".meta.json", {
                    "kind": kind, "model": model, "fallback": use_fallback,
                    "route": route,
                    "wallSeconds": wall,
                    "attempt": attempt, "usage": usage, "finishedAt": now(),
                    "promptSha256": hashlib.sha256(p.encode()).hexdigest()})
                await bump(f"{kind}_done")
                return obj
            except Exception as e:
                last_err = str(e)[:500]
                await bump(f"{kind}_fail")
                log(f"FAIL {kind} {os.path.basename(out_path)} attempt{attempt}: {last_err[:200]}")
                quota_err = re.search(r"429|RESOURCE_EXHAUSTED|rate.?limit|too many requests|usage limit|quota", last_err, re.I)
                if kind == "luna" and quota_err and not use_fallback and not use_haiku:
                    # Gemini frame exhausted: hand over to agy fallback model
                    # (Claude/GPT frame) until the reset named in the error.
                    m = re.search(r"Resets in (?:(\d+)h)?\s*(?:(\d+)m)?", last_err)
                    secs = (int(m.group(1) or 0) * 3600 + int(m.group(2) or 0) * 60) if m else 5400
                    gemini_reset_at = time.time() + max(600, secs)
                    luna_fallback_until = gemini_reset_at
                    retries_eff += 1  # quota failure must not eat a real retry
                    log(f"FALLBACK luna -> {LUNA_FALLBACK_MODEL} for {max(600, secs)}s")
                    await asyncio.sleep(2)
                elif kind == "luna" and quota_err and use_fallback:
                    # Fallback frame also exhausted: stop handing over and
                    # wait for the Gemini reset (sooner than Claude/GPT 5h).
                    luna_fallback_until = 0.0
                    cooldown_until[kind] = max(time.time() + 300, gemini_reset_at)
                    retries_eff += 1
                    log(f"FALLBACK EXHAUSTED; luna waits until Gemini reset "
                        f"({int(cooldown_until[kind] - time.time())}s)")
                    await asyncio.sleep(2)
                elif re.search(r"429|rate.?limit|too many requests|usage limit|quota|websocket|failed to connect", last_err, re.I):
                    cooldown_until[kind] = time.time() + min(900, 120 * attempt)
                    log(f"COOLDOWN {kind}")
                    if attempt < retries_eff:
                        await asyncio.sleep(10 * attempt)
                elif attempt < retries_eff:
                    await asyncio.sleep(10 * attempt)
                if attempt >= retries_eff:
                    dump_json(out_path + ".failed.json",
                              {"error": last_err, "attempts": attempt, "at": now()})
                    raise
            finally:
                if kind == "sol" or (kind == "luna" and not use_haiku):
                    sem_codex.release()
                if kind == "luna" and not use_haiku:
                    sem_luna_total.release()
                if via_claude:
                    sem_claude_frame.release()
                if use_haiku:
                    sem_haiku.release()
                if use_fallback:
                    sem_fallback.release()



# ---------------- shared prompt material ----------------

GATE_DEFS = """## ゲート定義（改訂版・2026-12-10 Ren決定）
- ゲート条件: 未解消 S1 = 0 かつ 未解消 S2a = 0。S2b・S3 はゲートをブロックしない（記録はする）。
- S1: 臨床的内容の誤り（治療・診断の判断を誤らせうる記述、所見の読み違い、診断基準の条件欠落、緊急性の過小表現など）。
- S2a: 主張そのものに裏づけがない（どの出典も支持しない事実主張）。
- S2b: 主張自体は支持可能だが引用の精度の問題（引用先の細部不一致、付け先のずれ）。文章が出典の言い回しをなぞっているかどうかは問題にしない。
- 読者向け本文（summary / keyPoints / optionExplanations / eraNote / aiAdvice / yomimono / tables）に「知識ファイル」や調査・執筆・査読などの制作工程への言及が混入している場合は、severity:"S2b"、type:"internal_process_leak" として必ず指摘する。これはS2b級の文言修正だが、公開前に必ず除去する（ゲート通過扱いにしない）。knowledgeGaps等の内部フィールド内の言及は対象外。
- S3: 書誌メタデータ等の軽微な問題。
- リスク階層: 高リスク記述（用量・禁忌・閾値・治療推奨・緊急対応）は一次資料（ガイドライン・公的機関・原著）の直接支持が必須。中リスクは信頼できる出典の支持が必要。低リスクの接続・整理の文は、出典の事実と装っていない限り許容する。
"""

FORMAT_SPEC = """## 解説フォーマット（量産仕様）
- summary: 覚えるべき結論だけを短く（目安80字以内、最大でも短い2文）。背景説明は入れない。
- keyPoints: 最大3件、各1行。summary や選択肢解説と重複する内容は入れない。
- optionExplanations: 全選択肢に verdict と解説。解説は「この症例でなぜ正解／なぜ違うか」の判別点だけを1〜2文で。要旨の繰り返し禁止。
- aiAdvice（表示名「AI ADVICE」）: 受験者・先輩視点の1〜3文の助言。温かく具体的に。
- yomimono: 問題を入口にした200〜400字の読み物コラム。事実主張は裏づけ可能な範囲に限定し、語りは自由。400字を超えない。
- tables: 比較が文章より効く場合のみ構造化テーブル（title/columns/rows）。無理に付けない。
- eraNote: 試験当時の正答・標準と現在の標準が異なる場合は明記。同じなら null。
- knowledgeGaps: 知識ファイルで確認できなかった点を記録（内部用。読者向け本文には書かない）。
- 読者向け本文（summary / keyPoints / optionExplanations / eraNote / aiAdvice / yomimono / tables）では、「知識ファイル」や調査・執筆・査読などの制作工程に一切言及しない。「知識ファイルによると／にない／で確認できない」のような工程都合の言い回しは禁止。根拠の限界を示す必要がある場合は、工程ではなく医学的根拠そのものの限界として書く（例:「乳児での適応・時期を直接示すガイドライン級の根拠は限られている」）か、その文を書かず knowledgeGaps にだけ記録する。
- 各選択肢の解説には根拠出典を "conceptId:sourceId" 形式で sourceIds に入れる。
- 事実の記述は添付の知識ファイルの statements / sources の範囲内でのみ行う。知識ファイルに無い事実は書かない。
- 出典の言い回しをなぞらず、自分の言葉で書く。数値・閾値・基準値そのものは事実として正確に保つ。
- 用量・禁忌・閾値などの高リスク情報は知識ファイルの高リスク文（ガイドライン級出典付き）に基づいてのみ書く。
- 商業的な問題解説サイトの内容は一切使わない。Minds へのリンクは書かない。
"""

CORE_CHECKLIST = """## 執筆チェックリスト（一般化・条件省略の防止）
- 主語とスコープは「この問題（この症例・この設定）では〜」に固定する。疾患一般の頻度・網羅的説明・治療選択へ広げない。
- 「必ず」「〜が多い」「一般的には」「典型的には」「第一選択」などの頻度・断定表現を使う場合は、問題文または知識ファイルに明示された条件・対象集団を同じ文内に併記する。併記できないなら、その文は書かない。
- 診断基準・閾値・治療適応は、知識ファイルにある条件を省略せずに書く。条件を落として断定しない。
- 修正や補足のために新しい事実を足さない。知識ファイルの範囲内でのみ書く。
- 図が公式非公表（withheld）の場合は、画像所見を推測して書かない。「図は公式に非公表」と明記し、問題文と知識の範囲で判別点を説明する。
- 読者向け本文に制作工程の言葉（知識ファイル、調査担当、執筆担当、査読、事前監査、プロンプト等）を出さない。根拠不足を本文で言い訳せず、主張を限定・削除するか、医学的根拠の限界として言い換える。
"""

BANNED_SOURCE_RE = re.compile(
    r"(medu4|q-assist|igaku-shoin\.co\.jp/kokushi|kokushi|m3\.com|medilink|"
    r"e-quali|doctor-agent|hokenshi|minds\.jcqhc)", re.I)


def grading_text(q):
    g = q["grading"]
    if g["type"] == "exact_set":
        note = (g.get("treatment") or {}).get("note")
        return f"公式正答: {g.get('answerLabels')}" + (f" / 取扱い: {note}" if note else "")
    if g["type"] == "accepted_sets":
        return f"公式正答（複数組合せを正解として採点）: {g.get('acceptedLabelSets')} / 処置: {(g.get('treatment') or {}).get('note','')}"
    if g["type"] == "excluded":
        return f"公式処置: 採点対象から除外（正解なし） / {(g.get('treatment') or {}).get('note','')}"
    if g["type"] == "exact_numeric":
        return f"公式正答（数値）: {g.get('answerValuePrinted')} {q['response'].get('unit','')}"
    return json.dumps(g, ensure_ascii=False)


def expected_verdicts(q):
    labels = [o["label"] for o in q["options"]]
    g = q["grading"]
    if g["type"] == "exact_set":
        correct = set(g.get("answerLabels") or [])
        return {x: ("correct" if x in correct else "incorrect") for x in labels}
    if g["type"] == "accepted_sets":
        correct = set()
        for s in g.get("acceptedLabelSets") or []:
            correct.update(s)
        return {x: ("correct" if x in correct else "incorrect") for x in labels}
    if g["type"] == "excluded":
        return {x: "excluded" for x in labels}
    return {}


def qtext(q, with_answer=True):
    s = ""
    if q.get("stimulusText"):
        s += "【共有症例文】\n" + q["stimulusText"] + "\n【設問】\n"
    s += q["text"]
    for o in q["options"]:
        s += f"\n  {o['label']}. {o['text']}"
    if with_answer:
        s += f"\n  [{grading_text(q)}]"
    return s


def figure_paths(q):
    paths = []
    for f in q["figures"]:
        paths.extend(f["paths"])
    return paths


def fig_note_writer(q):
    paths = figure_paths(q)
    withheld = [f["assetKey"] for f in q["figures"] if not f["paths"]]
    s = ""
    if paths:
        s += "\n【図の参照】この問題には公式の図があります。下記の画像ファイルを Read ツールで実際に開いて、所見を確認してから書くこと。テキストだけから画像所見を推測して書くことは禁止する。\n"
        s += "\n".join("- " + p for p in paths) + "\n"
    if withheld:
        s += f"\n【図の非公表】次の図は公式に非公表（withheld）で画像が存在しません: {withheld}。画像所見を推測せず、その旨を明記し knowledgeGaps に記録すること。\n"
    return s


def fig_note_reviewer(q):
    paths = figure_paths(q)
    withheld = [f["assetKey"] for f in q["figures"] if not f["paths"]]
    s = ""
    if paths:
        s += "\n【図の参照】この問題には公式の図があります。下記の画像ファイルを Read ツールで実際に開いて、所見を確認してから判定すること。テキストだけから画像所見を推測しないこと。\n"
        s += "\n".join("- " + p for p in paths) + "\n"
    if withheld:
        s += f"\n【図の非公表】次の図は公式に非公表（withheld）です: {withheld}。解説が画像所見を推測して書いていたら S1 として指摘すること。\n"
    return s

# ---------------- classification ----------------

async def classify(questions, fields):
    field_by_id = {f["fieldId"]: f for f in fields}
    chapter_list = "\n".join(
        f"- {f['fieldId']}: [{f['part']}] {f['code'] or ''} {f['name']}" for f in fields)
    batches = [questions[i:i + 50] for i in range(0, len(questions), 50)]

    async def chapter_batch(idx, batch):
        qs = "\n\n".join(f"### {q['id']}（第{q['session']}回）\n{qtext(q, with_answer=False)}" for q in batch)
        prompt = f"""あなたは医師国家試験問題の分類担当です。各問題を、令和6年版医師国家試験出題基準の「分野（章）」1つに分類してください。主たる出題意図で判定し、必修・総論・各論の重なりは最も具体的な分野を優先してください。第111〜117回は旧基準時代の問題ですが、分類タクソノミーとしては令和6年版を用い、旧基準とのずれが疑われる場合は editionNote に記録してください。

## 分野一覧
{chapter_list}

出力: JSONのみ {{"records":[{{"id":"<問題ID>","fieldId":"<分野ID>","editionNote":null}}]}}
全{len(batch)}問を過不足なく含めること。

## 問題
{qs}
"""
        ids = {q["id"] for q in batch}
        def val(o):
            recs = o.get("records") or []
            if {r.get("id") for r in recs} != ids:
                return "record ids mismatch"
            if any(r.get("fieldId") not in field_by_id for r in recs):
                return "unknown fieldId"
            return True
        return await run_model("luna", prompt,
                               f"{WORK}/classify-chapter/out/batch{idx:03d}.json",
                               timeout=900, validator=val, priority="low")

    results = await asyncio.gather(*(chapter_batch(i, b) for i, b in enumerate(batches)))
    chapter_of = {}
    edition_notes = {}
    for r in results:
        for rec in r["records"]:
            chapter_of[rec["id"]] = rec["fieldId"]
            if rec.get("editionNote"):
                edition_notes[rec["id"]] = rec["editionNote"]
    log(f"chapter classification done: {len(chapter_of)}")

    # Mid-item classification: Luna primary + Sol blind, per field batches.
    by_field = collections.defaultdict(list)
    for q in questions:
        by_field[chapter_of[q["id"]]].append(q)

    async def mid_batch(kind, field, idx, batch):
        mid_list = []
        for m in field["majorItems"]:
            for x in m["midItems"]:
                small = "、".join(x["smallItems"][:12])
                mid_list.append(f"- {x['id']}: {m['name']} > {x['name']}" + (f"（小項目例: {small}）" if small else ""))
        qs = "\n\n".join(f"### {q['id']}（第{q['session']}回）\n{qtext(q, with_answer=False)}" for q in batch)
        prompt = f"""あなたは医師国家試験問題の分類担当です。分野「{field['name']}」の問題を、令和6年版出題基準の中項目1つに分類してください。主たる出題意図で判定してください。

## 中項目一覧
{chr(10).join(mid_list)}

出力: JSONのみ {{"records":[{{"id":"<問題ID>","curriculumId":"<中項目ID>"}}]}}
全{len(batch)}問を過不足なく含めること。

## 問題
{qs}
"""
        ids = {q["id"] for q in batch}
        valid = {x["id"] for m in field["majorItems"] for x in m["midItems"]}
        def val(o):
            recs = o.get("records") or []
            if {r.get("id") for r in recs} != ids:
                return "record ids mismatch"
            if any(r.get("curriculumId") not in valid for r in recs):
                return "unknown curriculumId"
            return True
        return await run_model(kind, prompt,
                               f"{WORK}/classify-mid-{kind}/out/{field['fieldId']}-{idx:03d}.json",
                               timeout=900, validator=val)

    mid_tasks = []
    task_meta = []
    for field in fields:
        qs = by_field[field["fieldId"]]
        for i in range(0, len(qs), 40):
            batch = qs[i:i + 40]
            for kind in ("luna", "sol"):
                mid_tasks.append(mid_batch(kind, field, i // 40, batch))
                task_meta.append(kind)
    mid_results = await asyncio.gather(*mid_tasks)
    luna_mid, sol_mid = {}, {}
    for kind, r in zip(task_meta, mid_results):
        target = luna_mid if kind == "luna" else sol_mid
        for rec in r["records"]:
            target[rec["id"]] = rec["curriculumId"]
    disagreements = [qid for qid in luna_mid if luna_mid[qid] != sol_mid.get(qid)]
    log(f"mid classification: agree {len(luna_mid) - len(disagreements)}/{len(luna_mid)}, disagreements {len(disagreements)}")

    # Adjudicate disagreements with Sonnet in batches, grouped by field.
    q_by_id = {q["id"]: q for q in questions}
    final_mid = dict(luna_mid)
    adj_by_field = collections.defaultdict(list)
    for qid in disagreements:
        adj_by_field[chapter_of[qid]].append(qid)

    async def adjudicate(field, idx, qids):
        mid_names = {}
        for m in field["majorItems"]:
            for x in m["midItems"]:
                mid_names[x["id"]] = f"{m['name']} > {x['name']}"
        items = []
        for qid in qids:
            items.append(f"### {qid}\n{qtext(q_by_id[qid], with_answer=False)}\n候補A: {luna_mid[qid]} {mid_names.get(luna_mid[qid],'')}\n候補B: {sol_mid[qid]} {mid_names.get(sol_mid[qid],'')}")
        prompt = f"""医師国家試験問題の中項目分類の不一致を裁定してください。各問題について候補A・候補Bのどちらが主たる出題意図に合うか判定してください。

出力: JSONのみ {{"records":[{{"id":"<問題ID>","curriculumId":"<候補Aまたは候補Bの中項目ID>"}}]}}

{chr(10).join(items)}
"""
        def val(o):
            recs = o.get("records") or []
            if {r.get("id") for r in recs} != set(qids):
                return "record ids mismatch"
            for r in recs:
                if r.get("curriculumId") not in (luna_mid[r["id"]], sol_mid[r["id"]]):
                    return "not a candidate"
            return True
        return await run_model("sonnet", prompt,
                               f"{WORK}/classify-adjudicate/out/{field['fieldId']}-{idx:03d}.json",
                               timeout=900, validator=val)

    adj_tasks = []
    for field in fields:
        qids = adj_by_field[field["fieldId"]]
        for i in range(0, len(qids), 25):
            adj_tasks.append(adjudicate(field, i // 25, qids[i:i + 25]))
    for r in await asyncio.gather(*adj_tasks):
        for rec in r["records"]:
            final_mid[rec["id"]] = rec["curriculumId"]

    mid_name = {}
    major_of = {}
    for f in fields:
        for m in f["majorItems"]:
            for x in m["midItems"]:
                mid_name[x["id"]] = f"{m['name']} > {x['name']}"
                major_of[x["id"]] = m["id"]
    records = [{
        "id": q["id"], "fieldId": chapter_of[q["id"]],
        "curriculumId": final_mid[q["id"]], "curriculumName": mid_name[final_mid[q["id"]]],
        "majorId": major_of[final_mid[q["id"]]],
        "editionNote": edition_notes.get(q["id"]),
        "classifiersAgreed": luna_mid[q["id"]] == sol_mid.get(q["id"]),
    } for q in questions]
    dump_json(f"{OUTPUT}/medical/classification.json", {
        "standard": "令和6年版医師国家試験出題基準（第118回から適用。第111〜117回は旧基準時代のため分類タクソノミーとして使用）",
        "records": records,
        "agreement": {"agree": len(questions) - len(disagreements), "disagree": len(disagreements)},
    })
    return {r["id"]: r for r in records}


# ---------------- concepts & knowledge ----------------

def validate_knowledge(obj, concept_id=None):
    if not isinstance(obj, dict):
        return "not object"
    if concept_id and obj.get("conceptId") != concept_id:
        return "conceptId mismatch"
    sources = obj.get("sources") or []
    if not sources:
        return "no sources"
    sids = [s.get("id") for s in sources]
    if len(set(sids)) != len(sids) or any(not s for s in sids):
        return "source ids duplicate/missing"
    for s in sources:
        url = s.get("url") or ""
        if BANNED_SOURCE_RE.search(url) or BANNED_SOURCE_RE.search(s.get("publisher") or ""):
            return f"banned source {url}"
        if not re.match(r"https?://", url):
            return f"source url invalid {url}"
    n_stmt = 0
    for sec in obj.get("sections") or []:
        for st in sec.get("statements") or []:
            n_stmt += 1
            refs = st.get("sourceIds") or []
            if not refs or any(r not in sids for r in refs):
                return "statement sourceIds invalid"
            if st.get("riskLevel") == "high":
                kinds = {s.get("kind") for s in sources if s.get("id") in refs}
                if not kinds & {"guideline", "official", "primary", "society"}:
                    return "high-risk statement without guideline/official/primary source"
    if n_stmt < 5:
        return "too few statements"
    return True


async def concepts_for_field(field, qs, seed_ids):
    """Cluster a field's questions (excluding already-explained) into concepts.

    Interim mode (ONLY_CONCEPTS/FINISH_KB): the placed concept files under
    OUTPUT/medical/concepts are canonical (chain queue + Muse lane claims
    are keyed to those conceptIds). Re-clustering via LLM cache produced
    different IDs and the ONLY filter matched almost nothing for the
    2026-12-11 newly clustered fields, so use the placed file trimmed to
    todo questions instead of overwriting it.
    """
    if ONLY_CONCEPTS or FINISH_KB:
        placed = f"{OUTPUT}/medical/concepts/{field['fieldId']}.json"
        if os.path.exists(placed):
            with open(placed, encoding="utf-8") as f:
                d = json.load(f)
            todo_ids = {q["id"] for q in qs}
            out = []
            for c in (d if isinstance(d, list) else d.get("concepts", [])):
                qids = [x for x in c.get("questionIds", []) if x in todo_ids]
                if qids:
                    out.append({**c, "questionIds": qids,
                                "fieldId": field["fieldId"]})
            if out:
                return out
    chunks = [qs[i:i + 40] for i in range(0, len(qs), 40)]

    async def chunk_concepts(idx, batch):
        items = "\n\n".join(f"### {q['id']}\n{qtext(q, with_answer=True)}" for q in batch)
        prompt = f"""医師国家試験「{field['name']}」分野の問題群を、解説生産のための概念クラスタに分けてください。
- 概念 = 疾患・病態・手技・制度などの知識単位。1概念あたり1〜8問が目安（同じ知識で複数問の正誤判定ができる単位）。
- 全問題を過不足なく、重複なく1概念に割り当てること。対象IDは次の{len(batch)}件ちょうど: {[q["id"] for q in batch]}
- conceptId は英語ケバブケースで一意に。既存概念と同一なら次の既存IDを再利用すること: {sorted(seed_ids)}

出力: JSONのみ {{"concepts":[{{"conceptId":"<id>","nameJa":"<日本語名>","nameEn":"<English>","questionIds":["<問題ID>"]}}]}}

## 問題
{items}
"""
        ids = {q["id"] for q in batch}
        def val(o):
            seen = [x for c in o.get("concepts") or [] for x in c.get("questionIds") or []]
            if sorted(seen) != sorted(ids):
                return f"question coverage mismatch missing={sorted(ids-set(seen))[:10]} extra={sorted(set(seen)-ids)[:10]} dup={[x for x in set(seen) if seen.count(x)>1][:10]}"
            cids = [c.get("conceptId") for c in o["concepts"]]
            if len(set(cids)) != len(cids) or any(not re.fullmatch(r"[a-z0-9][a-z0-9\-]*", c or "") for c in cids):
                return "conceptId invalid/duplicate"
            return True
        return await run_model("luna", prompt,
                               f"{WORK}/concepts/out/{field['fieldId']}-chunk{idx:03d}.json",
                               timeout=1200, validator=val, priority="low")

    chunk_results = await asyncio.gather(*(chunk_concepts(i, b) for i, b in enumerate(chunks)))
    raw = [c for r in chunk_results for c in r["concepts"]]
    if len(chunks) == 1:
        merged = raw
    else:
        prompt = f"""医師国家試験「{field['name']}」分野の概念クラスタ候補を統合してください。同一・ほぼ同一の概念は1つにまとめ、questionIds を合算してください。異なる疾患・病態は無理にまとめないこと（1概念1〜8問が目安、最大12問）。全問題を過不足なく保持すること。既存ID {sorted(seed_ids)} と同一概念ならそのIDを使うこと。

出力: JSONのみ {{"concepts":[{{"conceptId":"<id>","nameJa":"<日本語名>","nameEn":"<English>","questionIds":["<問題ID>"]}}]}}

## 候補
{json.dumps(raw, ensure_ascii=False)}
"""
        ids = {q["id"] for q in qs}
        def val(o):
            seen = [x for c in o.get("concepts") or [] for x in c.get("questionIds") or []]
            if sorted(seen) != sorted(ids):
                return f"question coverage mismatch missing={sorted(ids-set(seen))[:10]} extra={sorted(set(seen)-ids)[:10]} dup={[x for x in set(seen) if seen.count(x)>1][:10]}"
            cids = [c.get("conceptId") for c in o["concepts"]]
            if len(set(cids)) != len(cids):
                return "conceptId duplicate"
            return True
        merged = (await run_model("luna", prompt,
                                  f"{WORK}/concepts/out/{field['fieldId']}-merged.json",
                                  timeout=1200, validator=val, priority="low"))["concepts"]
    for c in merged:
        c["fieldId"] = field["fieldId"]
    dump_json(f"{OUTPUT}/medical/concepts/{field['fieldId']}.json", merged)
    return merged


RESEARCH_RULES = """## 調査ルール
- シェル（curl / python3）を使って公開情報源を実際に取得し、内容を確認すること。記憶だけで書かない。
- 出典優先順位: 日本の診療ガイドライン ＞ 公的機関（厚生労働省・PMDA等） ＞ 学会・大学公式 ＞ 査読論文・国際ガイドライン。
- 予備校・商業的な問題解説サイト（medu4、Q-Assist、m3等の解説コンテンツ）は恒久除外。Minds は内容確認のみ可で、出典としてURLを書かず、大量取得もしない。出典は書誌情報＋学会・発行元の一次ページURLで示す。
- statement 単位で sourceIds 必須。出典なき検証可能な事実は書かない。
- 誤選択肢に現れる疾患・薬剤・手技との対比事実を contrastNotes に必ず含める（正解側だけ調べると選択肢解説が書けない）。
- eraConsiderations に、出題年（第111〜120回＝2017〜2026年頃）時点の標準と現在の標準の差、ガイドライン版の変遷を記録する。最新版本文が入手不能なら、その旨と主張の限定範囲を明記する。
- 高リスク（用量・禁忌・閾値・治療推奨・緊急対応）はガイドライン級出典で確認できた場合のみ記載し riskLevel:"high" とする。確認できない高リスク情報は書かない。
- 診断基準・治療適応は条件・例外・適用範囲（対象・病期・重症度・ガイドライン版）を省略せず statement に含める。
- 【範囲キャップ・暫定運用】statements は合計25件程度・出典は10件程度を上限の目安とする。対象問題の選択肢判定に不要な治療用量・周辺知識は書かない。範囲を広げるより、対象問題の全選択肢の判別事実を揃えることを優先する。
- 出典URLは実際に取得して実在と内容を確認したものだけを書く（URL実在チェックは後工程でも決定論的に行う）。
"""


HAIKU_RULES = """## Haiku調査担当への追加規則（ベンチ実測 2026-12-11: カバレッジ13.1/20・URL実在74/91・MSD依存への対策）
- 【カバレッジ・チェックリスト必須】対象問題の全選択肢（正解・誤選択肢とも）について、optionCoverage に1件ずつ {questionId, label, discriminator（正誤を分ける事実）, sourceIds} を書くこと。1つでも欠けたら出力は検証で棄却される。誤選択肢の疾患・薬剤・手技についても「なぜ違うか」を示す対比事実を必ず調べること。
- 【一次資料必須】出典には日本の診療ガイドライン／公的機関／学会公式を最低1件含め、高リスク文はガイドライン級出典の本文を実際に取得して確認した場合のみ書く。検索結果の要約だけで引用しない。本文取得に失敗したガイドラインは出典に書かず、searchAttempts に記録すること。
- 【MSD Manual依存禁止】MSD Manual は出典全体で最大2件まで。MSDだけで支持される高リスク文は書かない。
- 【「確認できなかった」禁止条件】「確認できなかった」「取得できなかった」等の留保を書く場合は、searchAttempts に {topic, queries（実際に試した検索クエリ）, result} を必ず記録すること。記録なき留保は検証で棄却される。留保で済ませず、まず検索クエリを変えて再試行すること。
- 【URL自己チェック】出典URLは全件、curl等で実際に取得し実在と内容（題名・発行元の一致）を確認したものだけを書く。取得失敗（404/000）のURLは書かない。403の場合は代替の一次ページを探すこと。
- 【範囲キャップ厳守】statements 35件以下・出典12件以下。量より全選択肢の判別事実を優先する。
- 工程言語（「本調査では」「取得できなかった」等）を statements / contrastNotes 本文に書かない。未確認事項は searchAttempts にだけ記録する。
"""

def research_rules():
    return RESEARCH_RULES + (HAIKU_RULES if research_route() == "haiku" else "")

def validate_knowledge_haiku(obj, cid, qs, require_coverage=True):
    v = validate_knowledge(obj, cid)
    if v is not True:
        return v
    if research_route() != "haiku":
        return True
    srcs = obj.get("sources") or []
    if len(srcs) > 12:
        return "haiku scope cap: sources > 12"
    n_stmt = sum(len(sec.get("statements") or []) for sec in obj.get("sections") or [])
    if n_stmt > 35:
        return "haiku scope cap: statements > 35"
    if not any(s.get("kind") in ("guideline", "official", "society") for s in srcs):
        return "haiku: no guideline/official/society source"
    msd = sum(1 for s in srcs if "msd" in ((s.get("url") or "") + (s.get("publisher") or "")).lower())
    if msd > 2:
        return f"haiku: MSD Manual dependence ({msd} sources)"
    cov = obj.get("optionCoverage") or []
    seen = {(c.get("questionId"), c.get("label")) for c in cov}
    expected = {(q["id"], o["label"]) for q in qs for o in q["options"]}
    # kbfix of a non-Haiku KB has no optionCoverage to preserve; coverage is
    # enforced at research time and by strengthened Opus preaudit instead.
    if require_coverage and seen != expected:
        return f"haiku optionCoverage mismatch missing={sorted(expected-seen)[:8]} extra={sorted(seen-expected)[:8]}"
    sids = {s.get("id") for s in srcs}
    for c in cov:
        if not (c.get("discriminator") or "").strip():
            return "haiku optionCoverage empty discriminator"
        refs = c.get("sourceIds") or []
        if not refs or any(r not in sids for r in refs):
            return "haiku optionCoverage sourceIds invalid"
    body = json.dumps(obj.get("sections") or [], ensure_ascii=False) + json.dumps(obj.get("contrastNotes") or [], ensure_ascii=False)
    if re.search(r"確認できなかった|取得できなかった|確認できない", body) and not obj.get("searchAttempts"):
        return "haiku: unverified caveat without searchAttempts record"
    return True


async def research_concept(concept, qs, seed_knowledge):
    cid = concept["conceptId"]
    out = f"{WORK}/knowledge/out/{cid}.json"
    confirmed = f"{OUTPUT}/medical/knowledge/{cid}.json"
    if os.path.exists(confirmed):
        # Interim quota guard: never re-research a confirmed knowledge file.
        kb = load_json(confirmed)
        if not os.path.exists(out):
            dump_json(out, kb)
        return kb
    if os.path.exists(out):
        # Existing researched KB (any model) is reused; route change alone
        # must not trigger re-research. Quality is enforced at preaudit.
        try:
            kb = load_json(out)
            if validate_knowledge(kb, cid) is True:
                return kb
        except Exception:
            pass
    if cid in seed_knowledge and not os.path.exists(out):
        kb = dict(seed_knowledge[cid])
        kb["questionIds"] = sorted(set(kb.get("questionIds") or []) | set(concept["questionIds"]))
        dump_json(out, kb)
        return kb
    items = "\n\n".join(f"### {q['id']}（第{q['session']}回）\n{qtext(q, with_answer=True)}" for q in qs)
    prompt = f"""あなたは医学情報の調査担当です。概念「{concept['nameJa']}（{concept['nameEn']}）」について、医師国家試験の解説執筆に使う知識ファイルを作成してください。下記の対象問題すべての正誤判定に必要な事実（誤選択肢の対比事実を含む）をカバーすること。

{research_rules()}
出力: 下記スキーマのJSONのみ。前置き・コードフェンスは付けない。
{{
  "conceptId": "{cid}", "nameJa": "{concept['nameJa']}", "nameEn": "{concept['nameEn']}",
  "questionIds": {json.dumps(concept['questionIds'])},
  "sections": [{{"type": "definition|pathophysiology|epidemiology|symptoms|diagnosis|treatment|prognosis|other", "title": "<節名>", "statements": [{{"text": "<事実文>", "riskLevel": "high|medium|low", "sourceIds": ["S1"]}}]}}],
  "contrastNotes": [{{"topic": "<対比対象>", "points": "<対比事実>", "sourceIds": ["S1"]}}],
  "eraConsiderations": ["<時代差・版の変遷>"],
  "sources": [{{"id": "S1", "title": "<題名>", "publisher": "<発行元>", "url": "<一次ページURL>", "kind": "guideline|official|society|primary|review", "points": "<この出典が支持する内容>"}}],
  "optionCoverage": [{{"questionId": "<問題ID>", "label": "<選択肢ラベル>", "discriminator": "<正誤を分ける事実>", "sourceIds": ["S1"]}}],
  "searchAttempts": [{{"topic": "<未確認事項>", "queries": ["<試した検索クエリ>"], "result": "<結果>"}}],
  "researchedBy": "interim research (model stamped from stage meta)", "researchedAt": "2026-12-11",
  "verificationState": "AI調査（人間による十分な検証は未実施）"
}}

## 対象問題
{items}
"""
    kb = await run_model("luna", prompt, out, timeout=1800,
                         validator=lambda o: validate_knowledge_haiku(o, cid, qs))
    # Stamp actual research model (Hydrogen or agy fallback) from stage meta;
    # the prompt template names Hydrogen, which is wrong after a handover.
    try:
        actual = load_json(out + ".meta.json").get("model")
        if actual and actual not in (kb.get("researchedBy") or ""):
            via = "claude -p" if actual == "haiku" else "agy"
            kb["researchedBy"] = f"{actual} ({via}, ai-server; interim 2026-12-11)"
            dump_json(out, kb)
    except Exception:
        pass
    return kb


def url_existence_check(kb):
    """Deterministic source-URL fetch check (interim: mandatory before preaudit)."""
    import subprocess
    results = []
    for src in kb.get("sources") or []:
        url = src.get("url") or ""
        try:
            r = subprocess.run(["curl", "-sL", "-o", "/dev/null", "-w", "%{http_code}",
                                "--max-time", "20", "-A", "Mozilla/5.0", url],
                               capture_output=True, text=True, timeout=30)
            code = (r.stdout or "").strip() or "000"
        except Exception:
            code = "000"
        results.append({"id": src.get("id"), "url": url, "http": code})
    return results


async def preaudit_and_fix(concept, qs):
    cid = concept["conceptId"]
    confirmed = f"{OUTPUT}/medical/knowledge/{cid}.json"
    if os.path.exists(confirmed):
        # Already preaudited/confirmed in an earlier run; do not spend Opus/Hydrogen.
        return load_json(confirmed), {"conceptId": cid, "gaps": [], "verdict": "ok",
                                      "note": "confirmed KB reused (interim)"}
    kb = load_json(f"{WORK}/knowledge/out/{cid}.json")
    haiku_sourced = any(m in (kb.get("researchedBy") or "") for m in ("haiku", "muse"))  # muse lane gets same strengthened preaudit
    urlcheck = await asyncio.to_thread(url_existence_check, kb)
    dump_json(f"{WORK}/preaudit/urlcheck-{cid}.json", urlcheck)
    items = "\n\n".join(f"### {q['id']}（第{q['session']}回）\n{qtext(q, with_answer=True)}" for q in qs)
    images = []
    for q in qs:
        images.extend(figure_paths(q))
    images = list(dict.fromkeys(images))[:16]
    prompt = f"""あなたは医学知識ファイルの事前監査者です。解説執筆の前に、以下の知識ファイルについて「条件・例外・適用範囲の欠落」を点検してください。執筆・調査とは独立に監査すること。図が添付されている場合は所見も確認すること。

点検観点:
1. 診断基準・治療適応の statement に、条件（対象患者・病期・重症度・年齢・ガイドラインの版）が欠けていないか。一般化して読める危険な statement はどれか。
2. 例外・禁忌・適用外となるケースの記述が欠けていないか。
3. 下記の対象問題（第111〜120回）の正誤判定に必要な事実が知識ファイルに存在するか。時代差（出題時点 vs 現在）の記録は十分か。
4. 高リスク文（用量・禁忌・閾値・治療推奨・緊急対応）に出典が付いているか、出典の kind が guideline/official/primary 級か。
5. 出典URL実在チェック結果（下記）で取得失敗（000/404等）の出典は、弱い出典として gaps に kind:"weak_source" で挙げること（403は実在しうるため、その旨を detail に書く）。範囲膨張（対象問題に不要な用量等）や断定過剰も指摘すること。
{"【Haiku調査KBへの強化監査】この知識ファイルはHaiku調査（ベンチ: カバレッジ不足・MSD依存・ガイドライン本文未取得が系統的）。次を必ず点検し、該当すればgapsに挙げること: (a)対象問題の全選択肢の判別事実がoptionCoverageと本文に揃っているか（1つでも欠ければmissing_fact） (b)MSD Manualや検索要約のみに依拠するstatement（weak_source） (c)ガイドライン本文未取得のまま引用している高リスク文（weak_source） (d)「確認できなかった」留保に対応するsearchAttempts記録があるか、検索が不十分でないか (e)出典URL取得失敗は403でも代替一次ページ未提示ならweak_source。品質基準はHydrogen調査時と同一で、緩めない。" if haiku_sourced else ""}
図ファイル（あれば Read で開いて確認）: {images}

## 出典URL実在チェック結果
{json.dumps(urlcheck, ensure_ascii=False)}

出力: JSONのみ {{"conceptId":"{cid}","gaps":[{{"kind":"missing_condition|missing_exception|missing_fact|weak_source|overgeneral_statement","target":"<対象>","detail":"<何が欠けているか>"}}],"verdict":"ok|gaps_found"}}

## 対象問題
{items}

## 知識ファイル
{json.dumps(kb, ensure_ascii=False)}
"""
    audit = await run_model("sol", prompt, f"{WORK}/preaudit/out/{cid}.json",
                            images=images, timeout=1200, prompt_sensitive=True,
                            validator=lambda o: True if o.get("conceptId") == cid and isinstance(o.get("gaps"), list) else "schema")
    # Deterministic: dead source URLs (000/404) are weak_source gaps even if
    # the auditor missed them; quality bar does not depend on model attention.
    dead = [r for r in urlcheck if r["http"] in ("000", "404")]
    if dead and not any(g.get("kind") == "weak_source" for g in audit.get("gaps") or []):
        audit.setdefault("gaps", []).append(
            {"kind": "weak_source", "target": ",".join(r["id"] or "?" for r in dead),
             "detail": f"出典URL取得失敗 {[(r['id'], r['http']) for r in dead]}。実在する一次ページへ差し替えるか出典と依拠statementを除去すること。"})
        audit["verdict"] = "gaps_found"
    if not audit.get("gaps"):
        dump_json(f"{OUTPUT}/medical/knowledge/{cid}.json", kb)
        return kb, audit
    fix_prompt = f"""あなたは医学情報の調査担当です。以下の知識ファイルについて、事前監査で指摘された欠落を、公開情報源を実際に参照して補ってください。

{research_rules()}
- 既存 statement の削除はしない。範囲の限定が必要な場合は text に条件を追記してよい（出典がその条件を支持する場合のみ）。
- 新しい出典IDは既存と重複させない。スキーマは入力と同じ。
- 出力は知識ファイル全体のJSONのみ。前置き・コードフェンスは付けない。

## 監査指摘
{json.dumps(audit, ensure_ascii=False)}

## 知識ファイル（現行）
{json.dumps(kb, ensure_ascii=False)}
"""
    fixed = await run_model("luna", fix_prompt, f"{WORK}/kbfix/out/{cid}.json",
                            timeout=1800, validator=lambda o: validate_knowledge_haiku(o, cid, qs, require_coverage=False),
                            priority="fix", prompt_sensitive=True)
    # Muse lane provenance: kbfix (Haiku) must not overwrite researchedBy=muse.
    if "muse" in (kb.get("researchedBy") or ""):
        fixed["researchedBy"] = kb["researchedBy"] + "; audit-gap supplement by haiku kbfix"
    dump_json(f"{OUTPUT}/medical/knowledge/{cid}.json", fixed)
    return fixed, audit


# ---------------- writing & review ----------------

VISIBLE_LEAK_RE = re.compile(
    r"(知識ファイル|生産工程|制作工程|調査担当|執筆担当|修正担当|事前監査|プロンプト|"
    r"査読者|査読指摘|knowledgeGaps|sourceIds|contrastNotes)")

def visible_leak(texts):
    for t in texts:
        if isinstance(t, str) and VISIBLE_LEAK_RE.search(t):
            return f"internal process language in reader-facing text: {VISIBLE_LEAK_RE.search(t).group(1)}"
    return None

def validate_core(q, concept_id):
    exp = expected_verdicts(q)
    def val(o):
        if o.get("questionId") != q["id"]:
            return "questionId mismatch"
        if not (o.get("summary") or "").strip():
            return "empty summary"
        if len(o.get("keyPoints") or []) > 3:
            return "keyPoints > 3"
        opts = o.get("optionExplanations") or []
        if [x.get("label") for x in opts] != [x["label"] for x in q["options"]]:
            return "option labels mismatch"
        leak = visible_leak([o.get("summary"), o.get("eraNote")]
                            + list(o.get("keyPoints") or [])
                            + [x.get("explanation") for x in opts])
        if leak:
            return leak
        for x in opts:
            if exp and x.get("verdict") != exp[x["label"]]:
                return f"verdict mismatch {x['label']}"
            if not (x.get("explanation") or "").strip():
                return "empty option explanation"
            for sid in x.get("sourceIds") or []:
                if not sid.startswith(concept_id + ":"):
                    return f"sourceId concept mismatch {sid}"
        return True
    return val


def validate_free(q):
    def val(o):
        if o.get("questionId") != q["id"]:
            return "questionId mismatch"
        if not (o.get("aiAdvice") or "").strip():
            return "empty aiAdvice"
        y = o.get("yomimono") or ""
        if not (150 <= len(y) <= 430):
            return f"yomimono length {len(y)}"
        texts = [o.get("aiAdvice"), y]
        for t in o.get("tables") or []:
            if not t.get("title") or not t.get("columns") or not isinstance(t.get("rows"), list):
                return "table shape"
            if any(len(r) != len(t["columns"]) for r in t["rows"]):
                return "table row width"
            texts.append(t.get("title"))
            texts.extend(str(x) for x in t.get("columns") or [])
            for row in t.get("rows") or []:
                texts.extend(str(x) for x in row)
        leak = visible_leak(texts)
        if leak:
            return leak
        return True
    return val


def assemble(core, free):
    return {
        "questionId": core["questionId"], "summary": core["summary"],
        "keyPoints": core.get("keyPoints") or [],
        "optionExplanations": core.get("optionExplanations") or [],
        "eraNote": core.get("eraNote"), "knowledgeGaps": core.get("knowledgeGaps") or [],
        "aiAdvice": free.get("aiAdvice"), "yomimono": free.get("yomimono"),
        "tables": free.get("tables") or [],
    }


def compression_needed(e):
    return (len(e.get("summary") or "") > 110 or len(e.get("yomimono") or "") > 430
            or sum(len(x) for x in e.get("keyPoints") or []) > 220
            or any(len(o.get("explanation") or "") > 220 for o in e.get("optionExplanations") or []))


async def write_question(q, concept, kb):
    cid = concept["conceptId"]
    kb_json = json.dumps(kb, ensure_ascii=False)
    core_prompt = f"""あなたは医師国家試験の解説執筆者です。以下の問題について、解説の「コア部分」だけを作成してください（AI ADVICE・読み物・表は後工程）。

{FORMAT_SPEC}
{CORE_CHECKLIST}
- 採点取扱い: {grading_text(q)}。verdict は公式処置と一致させること（採点除外なら全選択肢 verdict:"excluded" とし、なぜ正解が得られないかを説明する。複数組合せ正解なら、認められた組合せに含まれる選択肢を correct とし、eraNote に組合せを明記する。数値解答なら optionExplanations は空配列とし、計算過程を summary/keyPoints で示す）。
出力: JSONのみ {{"questionId":"{q['id']}","summary":"<要旨>","keyPoints":["<要点>"],"optionExplanations":[{{"label":"a","verdict":"correct|incorrect|excluded","explanation":"<解説>","sourceIds":["{cid}:S#"]}}],"eraNote":"<時代差があれば記述、なければ null>","knowledgeGaps":["<不足>"]}}

## 問題（第{q['session']}回）
{qtext(q, with_answer=True)}
{fig_note_writer(q)}
## 知識ファイル（概念: {cid}、事前監査済み）
{kb_json}
"""
    core = await run_model("sonnet", core_prompt, f"{WORK}/write-core/out/{q['id']}.json",
                           timeout=1200, validator=validate_core(q, cid), prompt_sensitive=True)
    free_prompt = f"""あなたは医師国家試験の解説執筆者です。以下の問題のコア解説は完成済みです。自由記述パート（AI ADVICE・読み物・比較表）だけを作成してください。コアは変更しないこと。

{FORMAT_SPEC}
{CORE_CHECKLIST}
出力: JSONのみ {{"questionId":"{q['id']}","aiAdvice":"<AI ADVICE>","yomimono":"<読み物260〜340字、400字厳守。文字数を数えてから出力>","tables":[{{"title":"<表題>","columns":["<列>"],"rows":[["<セル>"]]}}]}}
（tables 不要なら空配列）

## 問題（第{q['session']}回）
{qtext(q, with_answer=True)}
{fig_note_writer(q)}
## コア解説（完成済み）
{json.dumps(core, ensure_ascii=False)}

## 知識ファイル（概念: {cid}、事前監査済み）
{kb_json}
"""
    free = await run_model("sonnet", free_prompt, f"{WORK}/write-free/out/{q['id']}.json",
                           timeout=1200, validator=validate_free(q), prompt_sensitive=True)
    expl = assemble(core, free)
    if compression_needed(expl):
        comp_prompt = f"""以下の医師国家試験解説を圧縮してください。事実・条件・限定は落とさず、重複と背景説明だけを削ること。目標: summary 80字以内、keyPoints 最大3件・合計160字以内、選択肢解説は判別点のみ各140字以内、yomimono 200〜400字。verdict・sourceIds・eraNote の意味は変えないこと。読者向け本文に「知識ファイル」等の制作工程言及を残さないこと。

出力: 入力と同じスキーマのJSONのみ。

## 解説
{json.dumps(expl, ensure_ascii=False)}
"""
        def val(o):
            if o.get("questionId") != q["id"]:
                return "questionId mismatch"
            if validate_core(q, cid)(o) is not True:
                return validate_core(q, cid)(o)
            return validate_free(q)(o)
        expl = await run_model("sonnet", comp_prompt, f"{WORK}/compress/out/{q['id']}.json",
                               timeout=900, validator=val, prompt_sensitive=True)
    dump_json(f"{WORK}/assembled/{q['id']}.json", expl)
    return expl


def blocking_findings(findings):
    return [f for f in findings or []
            if f.get("severity") in ("S1", "S2a")
            or f.get("type") == "internal_process_leak"]

def gate_of(review):
    findings = review.get("findings") or []
    s1 = sum(1 for f in findings if f.get("severity") == "S1")
    s2a = sum(1 for f in findings if f.get("severity") == "S2a")
    leak = sum(1 for f in findings if f.get("type") == "internal_process_leak")
    return s1, s2a, (s1 == 0 and s2a == 0 and leak == 0)


def review_validator(q):
    def val(o):
        if o.get("questionId") != q["id"]:
            return "questionId mismatch"
        if not isinstance(o.get("findings"), list):
            return "findings missing"
        for f in o["findings"]:
            if f.get("severity") not in ("S1", "S2a", "S2b", "S3"):
                return "severity invalid"
        return True
    return val


async def review_question(q, concept, kb, expl, stage, prev_findings=None):
    cid = concept["conceptId"]
    prev = ""
    if prev_findings is not None:
        prev = f"""
## 前回査読の指摘（今回の版で解消されたか判定すること）
{json.dumps(prev_findings, ensure_ascii=False)}
出力JSONに "flagVerdicts":[{{"n":<指摘番号1始まり>,"cleared":true|false,"severityNow":"none|S1|S2a|S2b|S3","reason":"<理由>"}}] を追加すること。findings には変更箇所・直前後文脈で新たに見つかった問題だけを入れること。
"""
    prompt = f"""あなたは医師国家試験解説の査読者です。執筆・調査とは独立に、以下の解説を査読してください。

{GATE_DEFS}
## 査読タスク
1. verdict が公式処置（{grading_text(q)}）と一致しているか、引用 sourceIds が実在し内容と対応しているかを確認する。
2. 全フィールド（summary / keyPoints / optionExplanations / eraNote / aiAdvice / yomimono / tables）を点検し、問題があれば findings に重大度・対象フィールド・詳細・修正案を付けて列挙する。
3. aiAdvice と yomimono は臨床的・事実的な誤りだけを指摘すること。語り口・個性・文体は指摘しない。ただし読者向け本文への「知識ファイル」等の制作工程言及は例外として、severity:"S2b"、type:"internal_process_leak" で必ず指摘し、除去案を示すこと。
4. 憶測で指摘しない。知識ファイルと出典で確認できる範囲で判定し、必要に応じて出典ページ自体を取得して照合してよい（最大4件まで）。
5. 時代差（出題時点 vs 現在）の扱いが誤っていたら指摘する。公式正答を現在標準で書き換える提案はしない。
{prev}
出力: JSONのみ {{"questionId":"{q['id']}","gatePass":true|false,"findings":[{{"field":"<対象>","severity":"S1|S2a|S2b|S3","type":"<種別>","detail":"<指摘>","suggestedFix":"<修正案または null>"}}],"verdictCheck":"ok|<問題点>","summary":"<総評>"}}

## 問題（第{q['session']}回）
{qtext(q, with_answer=True)}
{fig_note_reviewer(q)}
## 解説（査読対象）
{json.dumps(expl, ensure_ascii=False)}

## 知識ファイル（概念: {cid}）
{json.dumps(kb, ensure_ascii=False)}
"""
    return await run_model("sol", prompt, f"{WORK}/{stage}/out/{q['id']}.json",
                           images=figure_paths(q), timeout=1500,
                           validator=review_validator(q), prompt_sensitive=True)


async def diff_fix(q, concept, kb, expl, findings, stage):
    cid = concept["conceptId"]
    blocking = blocking_findings(findings)
    prompt = f"""あなたは医師国家試験解説の修正担当です。査読指摘（S1/S2a、およびS2b級の internal_process_leak）の箇所だけを差分修正してください。

## 差分修正ルール
- 指摘箇所の文・フィールドだけを編集し、それ以外は一字も変えないこと。
- changedFields には、値が入力と少しでも異なるトップレベルフィールドをすべて列挙すること（選択肢1件・keyPoints1件・表1セルの変更でも、そのフィールド名を入れる）。
- 解消手段は削除・症例限定・条件明示を優先する。新規事実の追加は禁止（知識ファイルの範囲内のみ）。
- verdict・sourceIds の意味は変えない（指摘がそれ自体を対象とする場合を除く）。
{CORE_CHECKLIST}
出力: JSONのみ {{"questionId":"{q['id']}","explanation":<修正後の解説全体（入力と同スキーマ）>,"changedFields":["<変更したフィールド>"],"changeLog":[{{"field":"<対象>","before":"<変更前>","after":"<変更後>"}}]}}

## 査読指摘（解消対象）
{json.dumps(blocking, ensure_ascii=False)}

## 問題（第{q['session']}回）
{qtext(q, with_answer=True)}
{fig_note_writer(q)}
## 解説（修正対象）
{json.dumps(expl, ensure_ascii=False)}

## 知識ファイル（概念: {cid}）
{json.dumps(kb, ensure_ascii=False)}
"""
    def val(o):
        e = o.get("explanation") or {}
        if e.get("questionId") != q["id"]:
            return "questionId mismatch"
        changed = set(o.get("changedFields") or [])
        actual = {k for k, v in expl.items() if e.get(k) != v}
        if not actual <= changed:
            return f"changedFields must list every modified top-level field; missing {sorted(actual - changed)}"
        if validate_core(q, cid)(e) is not True:
            return validate_core(q, cid)(e)
        return validate_free(q)(e)
    out = await run_model("sonnet", prompt, f"{WORK}/{stage}/out/{q['id']}.json",
                          timeout=1200, validator=val, prompt_sensitive=True)
    return out["explanation"]


async def targeted_clearance(q, concept, kb, expl, findings, round_no):
    """Luna targeted research -> Sonnet fix -> Sol review. Returns (kb, expl, review)."""
    cid = concept["conceptId"]
    blocking = blocking_findings(findings)
    prompt = f"""あなたは医学情報の調査担当です。解説査読で残存した指摘について、公開情報源を実際に参照し、知識ファイルへ根拠を追加してください。

{research_rules()}
- 既存 statement の削除はしない。追加と範囲限定のみ。新出典IDは既存と重複させない。
- 出力は知識ファイル全体のJSONのみ。

## 残存指摘
{json.dumps(blocking, ensure_ascii=False)}

## 問題（第{q['session']}回）
{qtext(q, with_answer=True)}

## 知識ファイル（現行）
{json.dumps(kb, ensure_ascii=False)}
"""
    kb2 = await run_model("luna", prompt, f"{WORK}/clearance{round_no}-research/out/{q['id']}.json",
                          timeout=1800, validator=lambda o: validate_knowledge(o, cid),
                          priority="fix")
    expl2 = await diff_fix(q, concept, kb2, expl, findings, f"clearance{round_no}-fix")
    review = await review_question(q, concept, kb2, expl2, f"clearance{round_no}-review",
                                   prev_findings=blocking)
    return kb2, expl2, review


def researched_by(concept):
    """Actual research model for this concept, from the knowledge stage meta."""
    try:
        meta = load_json(f"{WORK}/knowledge/out/{concept['conceptId']}.json.meta.json")
        if meta.get("model"):
            via = "claude -p" if meta["model"] == "haiku" else "agy"
            return f"{meta['model']} ({via}, ai-server; interim 2026-12-11)"
    except Exception:
        pass
    return "gemini-4-hydrogen-high (agy, ai-server; interim 2026-12-11) / earlier concepts gpt-5.6-luna"


def finalize(q, cls, concept, expl, rounds_info, clearance):
    g = q["grading"]
    doc = {
        "questionId": q["id"], "examId": f"medical-{q['session']}",
        "curriculumId": cls["curriculumId"], "curriculumName": cls["curriculumName"],
        "fieldId": cls["fieldId"], "conceptId": concept["conceptId"],
        "officialAnswerLabels": g.get("answerLabels") or [],
        "summary": expl["summary"], "keyPoints": expl.get("keyPoints") or [],
        "optionExplanations": expl.get("optionExplanations") or [],
        "eraNote": expl.get("eraNote"), "aiAdvice": expl.get("aiAdvice"),
        "yomimono": expl.get("yomimono"), "tables": expl.get("tables") or [],
        "knowledgeGaps": expl.get("knowledgeGaps") or [],
        "provenance": {
            "writtenBy": "claude-sonnet (claude -p --model sonnet, ai-server)",
            "reviewedBy": "claude-opus (claude -p --model opus, ai-server; interim 2026-12-11)",
            "researchedBy": researched_by(concept),
            "writtenAt": "2026-12-11",
            "verificationState": "AI生成・AI検証（人間による十分な検証は未実施）",
            "pipeline": "B pipeline interim research(Hydrogen/Haiku)/Sonnet/Opus 2026-12-11 (Codex quota exhausted)",
            "figureFilesProvided": figure_paths(q),
            "figureWithheld": [f["assetKey"] for f in q["figures"] if not f["paths"]],
        },
        "review": {"gate": "unresolved S1 = 0 AND unresolved S2a = 0 (revised gate, Ren 2026-12-10)",
                   "rounds": rounds_info},
        "postReviewFix": None,
        "clearance": clearance,
        "publishable": True,
    }
    if g["type"] == "exact_numeric":
        doc["officialAnswerValue"] = g.get("answerValuePrinted")
        doc["officialAnswerUnit"] = q["response"].get("unit")
    if g["type"] in ("accepted_sets", "excluded"):
        doc["gradingTreatment"] = g
    dump_json(f"{OUTPUT}/explanations/medical/{q['session']}/{q['id']}.json", doc)
    stale = f"{OUTPUT}/quarantine/{q['id']}.json"
    if os.path.exists(stale):
        os.remove(stale)
    return doc


async def produce_question(q, cls, concept, kb):
    final_path = f"{OUTPUT}/explanations/medical/{q['session']}/{q['id']}.json"
    if os.path.exists(final_path):
        return {"id": q["id"], "status": "already_done"}
    expl = await write_question(q, concept, kb)
    review = await review_question(q, concept, kb, expl, "review1")
    s1, s2a, passed = gate_of(review)
    rounds = {"reviewRounds": 1, "diffFixRounds": 0, "clearanceRounds": 0,
              "firstReview": {"s1": s1, "s2a": s2a}}
    clearance = [{"round": "review1", "gatePass": passed, "s1": s1, "s2a": s2a}]
    findings = review.get("findings") or []
    for r in (1, 2):
        if passed:
            break
        expl = await diff_fix(q, concept, kb, expl, findings, f"diffix{r}")
        review = await review_question(q, concept, kb, expl, f"diffreview{r}",
                                       prev_findings=blocking_findings(findings))
        s1, s2a, passed = gate_of(review)
        rounds["reviewRounds"] += 1
        rounds["diffFixRounds"] = r
        clearance.append({"round": f"diffreview{r}", "gatePass": passed, "s1": s1, "s2a": s2a})
        findings = review.get("findings") or []
    for r in (1, 2):
        if passed:
            break
        kb, expl, review = await targeted_clearance(q, concept, kb, expl, findings, r)
        s1, s2a, passed = gate_of(review)
        rounds["reviewRounds"] += 1
        rounds["clearanceRounds"] = r
        clearance.append({"round": f"clearance{r}", "gatePass": passed, "s1": s1, "s2a": s2a})
        findings = review.get("findings") or []
    if not passed:
        dump_json(f"{OUTPUT}/quarantine/{q['id']}.json",
                  {"questionId": q["id"], "reason": "gate not passed after diff x2 + clearance x2",
                   "rounds": rounds, "clearance": clearance, "findings": findings, "at": now()})
        return {"id": q["id"], "status": "quarantined", "rounds": rounds}
    finalize(q, cls, concept, expl, rounds, clearance)
    return {"id": q["id"], "status": "published", "rounds": rounds}


async def produce_field(field, qs, cls_by_id, existing, seed_knowledge):
    t0 = time.time()
    field_qs = [q for q in qs if cls_by_id[q["id"]]["fieldId"] == field["fieldId"]]
    todo = [q for q in field_qs if q["id"] not in existing]
    log(f"FIELD {field['fieldId']} {field['name']}: total {len(field_qs)} todo {len(todo)}")
    if not todo:
        return {"fieldId": field["fieldId"], "total": len(field_qs), "todo": 0, "published": 0}
    concepts = await concepts_for_field(field, todo, set(seed_knowledge))
    if ONLY_CONCEPTS or FINISH_KB:
        kb_dir = f"{OUTPUT}/medical/knowledge"
        kb_done = ({x[:-5] for x in os.listdir(kb_dir) if x.endswith(".json")}
                   if os.path.isdir(kb_dir) else set())
        q_by_id = {q["id"]: q for q in todo}

        def _keep(c):
            if c["conceptId"] in ONLY_CONCEPTS:
                return True
            if FINISH_KB and c["conceptId"] in kb_done:
                return any(not os.path.exists(
                    f"{OUTPUT}/explanations/medical/{q_by_id[x]['session']}/{x}.json")
                    for x in c["questionIds"] if x in q_by_id)
            return False

        concepts = [c for c in concepts if _keep(c)]
        log(f"FIELD {field['fieldId']}: interim filter -> {len(concepts)} concepts")
        if not concepts:
            return {"fieldId": field["fieldId"], "total": len(field_qs),
                    "todo": len(todo), "published": 0}
    log(f"FIELD {field['fieldId']}: {len(concepts)} concepts")
    q_by_id = {q["id"]: q for q in todo}
    results = []

    async def concept_pipeline(concept):
        cqs = [q_by_id[x] for x in concept["questionIds"]]
        await research_concept(concept, cqs, seed_knowledge)
        kb, audit = await preaudit_and_fix(concept, cqs)
        outs = await asyncio.gather(
            *(produce_question(q, cls_by_id[q["id"]], concept, kb) for q in cqs),
            return_exceptions=True)
        res = []
        for q, o in zip(cqs, outs):
            if isinstance(o, Exception):
                dump_json(f"{OUTPUT}/quarantine/{q['id']}.json",
                          {"questionId": q["id"], "reason": f"pipeline error: {o}", "at": now()})
                res.append({"id": q["id"], "status": "error", "error": str(o)[:300]})
            else:
                res.append(o)
        return {"conceptId": concept["conceptId"], "preauditGaps": len(audit.get("gaps") or []),
                "results": res}

    concept_results = await asyncio.gather(*(concept_pipeline(c) for c in concepts),
                                           return_exceptions=True)
    errors = []
    for c, r in zip(concepts, concept_results):
        if isinstance(r, Exception):
            errors.append({"conceptId": c["conceptId"], "error": str(r)[:500]})
            for qid in c["questionIds"]:
                results.append({"id": qid, "status": "concept_error"})
        else:
            results.extend(r["results"])
    published = sum(1 for r in results if r["status"] in ("published", "already_done"))
    report = {
        "fieldId": field["fieldId"], "name": field["name"], "total": len(field_qs),
        "existing": len(field_qs) - len(todo), "todo": len(todo),
        "concepts": len(concepts), "published": published,
        "quarantined": sum(1 for r in results if r["status"] == "quarantined"),
        "errors": sum(1 for r in results if r["status"] in ("error", "concept_error")),
        "conceptErrors": errors, "wallSeconds": round(time.time() - t0),
        "finishedAt": now(), "results": results,
    }
    dump_json(f"{OUTPUT}/medical/field-reports/{field['fieldId']}.json", report)
    log(f"FIELD DONE {field['fieldId']}: published {published}/{len(todo)} "
        f"quarantined {report['quarantined']} errors {report['errors']} wall {report['wallSeconds']}s")
    return report


async def resource_monitor():
    while True:
        ok, load1, avail = resource_ok()
        log(f"RES load1={load1} availGiB={avail} stats={dict(stats)}")
        dump_json(f"{OUTPUT}/medical/status.json",
                  {"at": now(), "load1": load1, "availGiB": avail, "stats": dict(stats)})
        await asyncio.sleep(300)


async def main():
    questions = load_json(f"{INPUT}/questions.json")
    fields = load_json(f"{INPUT}/fields.json")
    existing = set(load_json(f"{INPUT}/existing-explanations.json"))
    seed_knowledge = load_json(f"{INPUT}/seed-knowledge.json")
    log(f"start: {len(questions)} questions, {len(fields)} fields, existing {len(existing)}, "
        f"caps global={GLOBAL_PAR} codex={CODEX_PAR} luna={LUNA_PAR} sol={SOL_PAR} claude={CLAUDE_PAR} "
        f"haiku={HAIKU_PAR} claudeFrame={CLAUDE_FRAME_PAR} research={RESEARCH_MODEL}->{research_route()}")
    monitor = asyncio.create_task(resource_monitor())
    cls_by_id = await classify(questions, fields)
    only = os.environ.get("ONLY_FIELDS")
    if only:
        wanted = set(only.split(","))
        fields = [f for f in fields if f["fieldId"] in wanted]
    if ONLY_CONCEPTS or FINISH_KB:
        have = {x[:-5] for x in os.listdir(f"{OUTPUT}/medical/concepts")
                if x.endswith(".json")}
        fields = [f for f in fields if f["fieldId"] in have]
        log(f"interim mode: ONLY_CONCEPTS={sorted(ONLY_CONCEPTS)} "
            f"FINISH_KB={FINISH_KB} fields={[f['fieldId'] for f in fields]}")
    reports = await asyncio.gather(
        *(produce_field(f, questions, cls_by_id, existing, seed_knowledge) for f in fields),
        return_exceptions=True)
    summary = {"finishedAt": now(), "stats": dict(stats), "fields": []}
    for f, r in zip(fields, reports):
        if isinstance(r, Exception):
            summary["fields"].append({"fieldId": f["fieldId"], "error": str(r)[:500]})
        else:
            summary["fields"].append({k: r[k] for k in
                                      ("fieldId", "name", "total", "existing", "todo", "concepts",
                                       "published", "quarantined", "errors", "wallSeconds") if k in r})
    dump_json(f"{OUTPUT}/medical/summary.json", summary)
    log("ALL DONE " + json.dumps(summary, ensure_ascii=False))
    monitor.cancel()


if __name__ == "__main__":
    asyncio.run(main())
