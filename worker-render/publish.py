#!/usr/bin/env python3
"""Publish generated Reader data from the VM. Run from a single VM checkout."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import fcntl
from hashlib import sha256
import json
from pathlib import Path
import re
import sys
import time
from urllib.parse import quote

from cloudflare_api import BUCKET, d1, encode, request, statement

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
PERMITTED = {"verified_permitted", "verified_conditional"}
LEAK_KEYS = {"grading", "treatment", "explanation", "verdict", "answerLabels", "acceptedLabelSets",
             "answerSequence", "answerValue", "answerValuePrinted", "excludedFromScoring",
             "correctOnlyScored", "multipleAnswersAccepted", "optionExplanations"}
SLUG = re.compile(r"[a-z][a-z-]*")
QID = re.compile(r"([a-z][a-z-]*)-(\d+)-([A-Za-z]+)-(\d{3})")
EXPLANATION = ("questionId", "summary", "keyPoints", "optionExplanations", "aiAdvice", "yomimono", "tables", "eraNote")
GRADING = ("type", "answerLabels", "acceptedLabelSets", "answerSequence", "answerValue", "answerValuePrinted", "treatment")
TREATMENT = ("excludedFromScoring", "multipleAnswersAccepted", "correctOnlyScored", "note")


def read(path, default=None):
    return json.loads(path.read_text()) if path.is_file() or default is None else default


def qualification_configs(directory):
    configs = {}
    for file in sorted(directory.glob("*.json")):
        if file.name.startswith("_") or file.name.endswith(".schema.json"):
            continue
        config = read(file)
        if config.get("publicationStatus") != "example":
            configs[file.stem] = config
    return configs


def has_unknown(value):
    if isinstance(value, dict):
        return any(has_unknown(item) for item in value.values())
    if isinstance(value, list):
        return any(has_unknown(item) for item in value)
    return value == "unknown"


def has_text(value):
    return isinstance(value, str) and bool(value.strip())


def license_gate(config, entry):
    # Keep the decision order and reasons aligned with reader/scripts/license-gate.mjs.
    entry = entry or {}
    status = entry.get("status", "unaudited")
    licenses = (config.get("license", {}), entry.get("license", {}))
    materials = [license.get("materials") or {} for license in licenses]
    question_text = [item.get("questionText") or {} for item in materials]
    answers = [item.get("answers") or {} for item in materials]
    policies = [*licenses, *question_text, *answers]
    excluded = list(dict.fromkeys(subject for license in licenses for subject in license.get("excludedSubjects", [])))
    warnings = []

    if status not in PERMITTED:
        reason = f"registry status: {status}"
    elif any(policy.get("reproduction") is False for policy in [*licenses, *question_text]):
        reason = "question reproduction prohibited"
    elif any(policy.get("reproduction") is False for policy in answers):
        reason = "answer reproduction prohibited"
    elif any(policy.get("modification") == "unknown" for policy in policies):
        reason = "modification unknown"
    elif any(policy.get("commercial_use") == "unknown" for policy in policies):
        reason = "commercial_use unknown"
    elif any(policy.get("commercial_use") == "prohibited" for policy in policies):
        reason = "commercial_use prohibited"
    elif (any((license.get("notification") or {}).get("required") is True or license.get("notification_required") is True
              for license in licenses)
          and not any(has_text((license.get("notification") or {}).get("recordedAt")) for license in licenses)):
        reason = "required notification has no recordedAt"
    elif (any(policy.get("reproduction") == "conditional" for policy in policies) and not excluded
          and not any(policy.get("reproduction") is True for policy in question_text)):
        reason = "conditional reproduction has no declared exclusions or material permissions"
    elif any(has_unknown(license) for license in licenses):
        reason = "license contains unknown value"
    else:
        reason = None
        if any(policy.get("commercial_use") == "conditional" for policy in policies):
            warnings.append("commercial_use conditional")
        if any(has_text(license.get("purposeCondition")) for license in licenses):
            warnings.append("purposeCondition applies")
        attribution = config.get("attribution") or {}
        if (any(policy.get("attribution_required") is True for policy in policies)
                and not any(has_text(attribution.get(key)) for key in ("sourceTemplate", "questionSourceTemplate"))):
            warnings.append("attribution required without attribution templates")
    return status, reason, warnings, excluded


def paper_short_label(config, block):
    return next((paper["shortLabel"] for paper in config.get("papers", []) if paper["id"] == block), block)


def check_excluded_block(config, excluded, block, qid):
    if not excluded:
        return
    subject = next((paper.get("subject") for paper in config.get("papers", []) if paper["id"] == block), None)
    match = next((item for item in excluded if item == block or item == subject), None)
    if match is not None:
        raise ValueError(f"{qid}: license excluded subject {match} (block {block})")


def digest(data):
    return sha256(data).hexdigest()


def fields(value, keys):
    return {key: value[key] for key in keys if key in value}


def treatment(value):
    return fields(value, TREATMENT) if isinstance(value, dict) else None


def assert_public(value):
    if isinstance(value, dict):
        unexpected = value.keys() & LEAK_KEYS
        if unexpected:
            raise ValueError(f"Answer fields in public data: {', '.join(sorted(unexpected))}")
        for child in value.values():
            assert_public(child)
    elif isinstance(value, list):
        for child in value:
            assert_public(child)


def question_codes(qid, config):
    _, session, block, number = QID.fullmatch(qid).groups()
    code = f"{int(session)}{paper_short_label(config, block)}{int(number)}"
    return code, (config.get("compactCode") or {}).get("prefix", "") + code


def bundle_path(source, qual, kind, session):
    return source / qual / kind / f"{session}.json"


def load_session(source, config, entry, index, excluded=()):
    qual = config["id"]
    session = int(entry["session"])
    if entry["status"] != "published":
        return {}, [], [], [], ("withheld", entry.get("questionCount") or 0, 0, 0, sorted(entry.get("excludedQuestionIds", [])))
    questions = read(bundle_path(source, qual, "questions", session))
    stimuli = read(bundle_path(source, qual, "stimuli", session))
    raw_grading = read(bundle_path(source, qual, "grading", session))
    assert_public(questions)
    assert_public(stimuli)
    ids = set()
    for q in questions["questions"]:
        parsed = QID.fullmatch(q["id"])
        if (not parsed or parsed[1] != qual or int(parsed[2]) != session or
                q["session"] != session or q["block"] != parsed[3] or q["number"] != int(parsed[4]) or
                q["id"] in ids or q.get("publicationStatus", "published") not in {"parsed", "published"}):
            raise ValueError(f"Malformed or non-public question {q['id']}")
        check_excluded_block(config, excluded, q["block"], q["id"])
        ids.add(q["id"])
    if not ids:
        raise ValueError(f"Published session {qual}/{session} has zero questions")
    grading = {}
    explanations = {}
    for qid in sorted(ids):
        answer = raw_grading["questions"][qid]
        spec = fields(answer["grading"], GRADING)
        if "treatment" in spec:
            spec["treatment"] = treatment(spec["treatment"])
        grading[qid] = {"grading": spec, "treatment": treatment(answer.get("treatment"))}
        expl_path = source / qual / "explanations" / str(session) / f"{qid}.json"
        if expl_path.is_file() and qid in entry.get("explanationIds", ids):
            expl = fields(read(expl_path), EXPLANATION)
            expl["questionId"] = qid
            if "optionExplanations" in expl:
                expl["optionExplanations"] = [fields(x, ("label", "verdict", "explanation")) for x in expl["optionExplanations"]]
            if "tables" in expl:
                expl["tables"] = [fields(x, ("title", "svg", "columns", "rows")) for x in expl["tables"]]
            explanations[qid] = expl
    index_rows = [row for row in index.get("questions", []) if row["id"] in ids]
    if {row["id"] for row in index_rows} != ids or len(index_rows) != len(ids):
        raise ValueError(f"Public index does not match {qual}/{session} questions")
    clean_index = []
    rows = []
    blocks = {}
    for q in index_rows:
        _, row_session, row_block, row_number = QID.fullmatch(q["id"]).groups()
        if (q["s"], q["b"], q["n"]) != (int(row_session), row_block, int(row_number)):
            raise ValueError(f"Public index fields do not match question ID {q['id']}")
        check_excluded_block(config, excluded, q["b"], q["id"])
        code, prefixed = question_codes(q["id"], config)
        clean = fields(q, ("id", "s", "b", "n", "x", "f", "st"))
        clean["e"] = int(q["id"] in explanations)
        clean_index.append(clean)
        rows.append([q["id"], qual, session, q["b"], q["n"], code, prefixed, int(bool(q.get("f"))), clean["e"], "published"])
        blocks[q["b"]] = blocks.get(q["b"], 0) + 1
    objects = {
        f"content/{qual}/questions/{session}.json": questions,
        f"content/{qual}/stimuli/{session}.json": stimuli,
        f"grading/{qual}/{session}.json": {
            **fields(raw_grading, ("schemaVersion", "examId", "session")), "questions": grading,
        },
        f"explanations/{qual}/{session}.json": {"explanations": explanations},
    }
    counts = ("published", entry.get("questionCount") or len(ids), len(ids),
              sum(g["grading"]["type"] == "excluded" for g in grading.values()), sorted(entry.get("excludedQuestionIds", [])))
    return objects, rows, [{"session": session, "questionCount": len(ids), "blocks": blocks}], clean_index, counts


def upsert(table, columns, values, conflict, increments=()):
    update = [f"{c}=excluded.{c}" for c in columns if c not in conflict and c not in increments]
    update += [f"{c}={table}.{c}+1" for c in increments]
    placeholders = ",".join("?" for _ in values)
    return statement(f"INSERT INTO {table}({','.join(columns)}) VALUES ({placeholders}) "
                     f"ON CONFLICT({','.join(conflict)}) DO UPDATE SET {','.join(update)}", *values)


class Publisher:
    def __init__(self, dry):
        self.dry = dry
        self.now = datetime.now(timezone.utc).isoformat()
        self.puts = 0
        self.rows = 0
        self.changed_sessions = 0
        self.hashes = {}
        if not dry:
            d1(statement((HERE / "schema.sql").read_text()))
            # Fetch hashes only for each changed group below, avoiding a full table scan.

    def rows_for(self, sql, *params):
        return [] if self.dry else d1(statement(sql, *params))[0]["results"]

    def changes(self, objects):
        if not objects:
            return {}
        keys = list(objects)
        for start in range(0, len(keys), 90):
            group = keys[start:start + 90]
            known = self.rows_for(f"SELECT object_key, sha256 FROM object_manifest WHERE object_key IN ({','.join('?' for _ in group)})", *group)
            self.hashes.update((item["object_key"], item["sha256"]) for item in known)
        data = {key: encode(value) for key, value in objects.items()}
        return {key: value for key, value in data.items() if self.hashes.get(key) != digest(value)}

    @staticmethod
    def put(item):
        key, data = item
        request("PUT", f"/r2/buckets/{BUCKET}/objects/{quote(key, safe='')}", data, raw=True)

    def upload(self, changes):
        if changes and not self.dry:
            with ThreadPoolExecutor(max_workers=8) as pool:
                list(pool.map(self.put, changes.items()))
        self.puts += len(changes)
        return [upsert("object_manifest", ("object_key", "sha256"), (k, digest(v)), ("object_key",))
                for k, v in changes.items()]

    def bump(self, scope):
        return upsert("revisions", ("scope", "revision", "updated_at"), (scope, 1, self.now), ("scope",), ("revision",))

    def commit(self, operations, rows):
        if operations and not self.dry:
            d1(*operations)
        self.rows += rows

    def store_qualification(self, config, license_status):
        qual = config["id"]
        config_json = encode(config).decode()
        previous = self.rows_for("SELECT registry_json, license_status, publication_status, sort_order "
                                 "FROM qualifications WHERE id = ?", qual)
        sort = config.get("sortOrder", previous[0]["sort_order"] if previous else 2**53)
        if previous == [{"registry_json": config_json, "license_status": license_status,
                         "publication_status": config["publicationStatus"], "sort_order": sort}]:
            return
        columns = ("id", "display_name", "authority", "url_slug", "publication_status", "license_status",
                   "planned_sessions_json", "curriculum_json", "sort_order", "registry_json")
        values = (qual, config["displayName"], config["authority"], config.get("urlSlug", qual),
                  config["publicationStatus"], license_status, encode(config.get("plannedSessions", [])).decode(),
                  encode(config.get("curriculum")).decode(), sort, config_json)
        self.commit([upsert("qualifications", columns, values, ("id",)), self.bump(qual),
                     self.bump(f"qual-meta:{qual}"), self.bump("@nav"), self.bump("*")], 1)

    def store_session(self, qual, session, objects, questions, counts):
        fingerprint = digest(encode([objects, questions, counts]))
        state = self.rows_for("""SELECT m.sha256, s.status FROM session_manifest m
                              JOIN sessions s ON s.qual=m.qual AND s.session=m.session
                              WHERE m.qual=? AND m.session=?""", qual, session)
        if state and state[0]["sha256"] == fingerprint:
            return
        changes = self.changes(objects)
        operations = self.upload(changes)
        status, count, published, grading_excluded, excluded = counts
        columns = ("qual", "session", "status", "question_count", "published_count", "revision", "updated_at",
                   "grading_excluded_count", "excluded_question_ids_json")
        values = (qual, session, status, count, published, 1, self.now, grading_excluded, encode(excluded).decode())
        operations.append(upsert("sessions", columns, values, ("qual", "session"), ("revision",)))
        operations.append(statement("DELETE FROM questions WHERE qual = ? AND session = ?", qual, session))
        # One JSON bind per chunk keeps statement variables and batch size bounded.
        for start in range(0, len(questions), 100):
            operations.append(statement("""INSERT INTO questions
                (qid, qual, session, block, number, code, code_prefixed, has_figure, has_explanation, publication_status, revision)
                SELECT json_extract(j.value,'$[0]'), s.qual, s.session, json_extract(j.value,'$[3]'),
                  json_extract(j.value,'$[4]'), json_extract(j.value,'$[5]'), json_extract(j.value,'$[6]'),
                  json_extract(j.value,'$[7]'), json_extract(j.value,'$[8]'), json_extract(j.value,'$[9]'), s.revision
                FROM json_each(?) j CROSS JOIN sessions s WHERE s.qual = ? AND s.session = ?""",
                                        encode(questions[start:start + 100]).decode(), qual, session))
        operations += [upsert("session_manifest", ("qual", "session", "sha256"),
                              (qual, session, fingerprint), ("qual", "session")), self.bump(qual), self.bump("*")]
        if (state[0]["status"] == "published" if state else False) != (status == "published"):
            operations.append(self.bump("@nav"))
        self.commit(operations, 1 + len(questions))
        self.changed_sessions += 1

    def store_metadata(self, objects, scope="*"):
        changes = self.changes(objects)
        if not changes:
            return
        operations = self.upload(changes) + [self.bump(scope)]
        if scope != "*":
            operations.append(self.bump("*"))
            if any(k.startswith("curricula/") for k in changes):
                operations.append(self.bump(f"qual-meta:{scope}"))
        self.commit(operations, 0)

    def previous_index(self, qual):
        key = f"content/{qual}/index.json"
        if not self.rows_for("SELECT 1 FROM object_manifest WHERE object_key = ?", key):
            existing = self.rows_for("SELECT session FROM sessions WHERE qual = ? AND status = 'published'", qual)
            if existing:
                raise ValueError(f"Existing {qual} sessions have no committed index. Run --qual {qual} first.")
            return {}
        return json.loads(request("GET", f"/r2/buckets/{BUCKET}/objects/{quote(key, safe='')}", raw=True))


def run(args):
    started = time.monotonic()
    manifest = read(args.site_data / "publish-manifest.json")["qualifications"]
    indexes = read(args.site_data / "public-index.json")
    ledger = read(args.license_registry)
    licenses = {entry["qualification_id"]: entry for entry in ledger["entries"]}
    configs = qualification_configs(args.config)
    if args.qual and args.qual not in configs:
        raise ValueError(f"Unknown qualification {args.qual}")
    if not configs or any(qual not in configs for qual in manifest):
        raise ValueError("Missing qualification configuration")
    publisher = Publisher(args.dry_run)
    if not args.qual:
        for row in publisher.rows_for("SELECT id FROM qualifications WHERE publication_status = 'published'"):
            qual = row["id"]
            if qual not in configs:
                publisher.commit([
                    statement("UPDATE qualifications SET publication_status = 'withheld' WHERE id = ?", qual),
                    publisher.bump(qual), publisher.bump(f"qual-meta:{qual}"), publisher.bump("@nav"), publisher.bump("*"),
                ], 1)
    eligible_quals = set()
    for qual, config in configs.items():
        if args.qual and qual != args.qual:
            continue
        if not SLUG.fullmatch(qual) or config["id"] != qual or config.get("urlSlug", qual) != qual:
            raise ValueError(f"Invalid qualification ID/slug {qual}")
        status, reason, warnings, excluded = license_gate(config, licenses.get(config.get("licenseRegistryId", qual)))
        if config["publicationStatus"] != "published":
            publisher.store_qualification(config, status)
            continue
        if reason:
            print(f"WITHHELD {qual}: {reason}", file=sys.stderr)
            publisher.store_qualification({**config, "publicationStatus": "withheld"}, status)
            continue
        eligible_quals.add(qual)
        for warning in warnings:
            print(f"WARNING {qual}: {warning}", file=sys.stderr)
        entries = {int(e["session"]): e for e in manifest.get(qual, {}).get("sessions", [])}
        if args.session is not None:
            if args.session not in entries:
                raise ValueError(f"No manifest entry for {qual}/{args.session}")
            entries = {args.session: entries[args.session]}
            old = publisher.previous_index(qual)
        else:
            old = {}
            for row in publisher.rows_for("SELECT session FROM sessions WHERE qual = ? AND status = 'published'", qual):
                entries.setdefault(row["session"], {"session": row["session"], "status": "withheld"})
        index = {"qualificationId": qual,
                 "sessions": [r for r in old.get("sessions", []) if r["session"] not in entries],
                 "questions": [r for r in old.get("questions", []) if r["s"] not in entries]}
        if excluded:
            # Preflight a restrictive change before writing any new sessions for this qualification.
            # A partial publish also retains other sessions and their previously indexed questions.
            for row in index["questions"]:
                check_excluded_block(config, excluded, row["b"], row["id"])
            if args.session is not None:
                for row in publisher.rows_for("""SELECT p.qid, p.block FROM questions p
                        JOIN sessions s ON s.qual = p.qual AND s.session = p.session
                        WHERE p.qual = ? AND p.session <> ? AND p.publication_status = 'published'
                        AND s.status = 'published'""", qual, args.session):
                    check_excluded_block(config, excluded, row["block"], row["qid"])
            for session, entry in entries.items():
                if entry["status"] == "published":
                    for question in read(bundle_path(args.site_data, qual, "questions", session))["questions"]:
                        check_excluded_block(config, excluded, question["block"], question["id"])
        publisher.store_qualification(config, status)
        for session, entry in sorted(entries.items()):
            objects, questions, sessions, search_rows, counts = load_session(args.site_data, config, entry, indexes.get(qual, {}), excluded)
            publisher.store_session(qual, session, objects, questions, counts)
            index["sessions"].extend(sessions)
            index["questions"].extend(search_rows)
        index["sessions"].sort(key=lambda r: r["session"])
        index["questions"].sort(key=lambda r: r["s"])
        assert_public(index)
        objects = {f"content/{qual}/index.json": index}
        curriculum = config.get("curriculum")
        if curriculum and curriculum.get("assignmentsFile"):
            tree = read(args.config.parent.parent / curriculum["file"], {})
            assignment_data = read(args.config.parent.parent / curriculum["assignmentsFile"], {})
            if tree and assignment_data:
                ids = {row["id"] for row in index["questions"]}
                assignments = {qid: mid for qid, mid in assignment_data["assignments"].items() if qid in ids}
                if args.session is not None:
                    key = f"curricula/{qual}-assignments.json"
                    if publisher.rows_for("SELECT 1 FROM object_manifest WHERE object_key = ?", key):
                        existing = json.loads(request("GET", f"/r2/buckets/{BUCKET}/objects/{quote(key, safe='')}", raw=True))
                        assignments = {qid: mid for qid, mid in existing["assignments"].items()
                                       if qid in ids and int(QID.fullmatch(qid)[2]) != args.session} | {
                                           qid: mid for qid, mid in assignments.items() if int(QID.fullmatch(qid)[2]) == args.session}
                objects[f"curricula/{qual}.json"] = tree
                objects[f"curricula/{qual}-assignments.json"] = {"assignments": assignments}
            else:
                # An empty object hash replaces any previously configured curriculum.
                objects[f"curricula/{qual}.json"] = None
                objects[f"curricula/{qual}-assignments.json"] = None
        publisher.store_metadata(objects, qual)
    if not args.qual:
        coverage = read(args.site_data / "coverage.json", {"qualifications": []})
        # Generator timestamps alone do not warrant a new publication revision.
        coverage.pop("generatedAt", None)
        coverage["qualifications"] = [row for row in coverage.get("qualifications", []) if row["id"] in configs]
        challenges = [read(file) for file in sorted((args.site_data / "challenges").glob("*/v*.json"))
                      if re.fullmatch(r"v\d+\.json", file.name)]
        challenges = [item for item in challenges if item.get("qualificationId") in eligible_quals]
        publisher.store_metadata({"meta/qualifications.json": {"registry": ledger, "qualifications": configs},
                                  "meta/coverage.json": coverage, "meta/challenges.json": challenges})
    print(f"{'DRY RUN (assuming empty target)' if args.dry_run else 'PUBLISHED'} "
          f"objects={publisher.puts} index_rows={publisher.rows} changed_sessions={publisher.changed_sessions} "
          f"seconds={time.monotonic() - started:.3f} started_at_utc={publisher.now}")


def self_test():
    class TestPublisher(Publisher):
        def __init__(self, previous):
            super().__init__(dry=True)
            self.previous = previous
            self.commits = []

        def rows_for(self, sql, *params):
            assert "sort_order" in sql
            assert params == ("medical",)
            return self.previous

        def commit(self, operations, rows):
            self.commits.append(operations)

    config = {"id": "medical", "displayName": "医師国家試験", "authority": "厚生労働省",
              "publicationStatus": "published"}
    ordered = {**config, "sortOrder": 10}
    license_status = "verified_permitted"
    current = {"registry_json": encode(ordered).decode(), "license_status": license_status,
               "publication_status": "published", "sort_order": 10}
    for label, desired, previous, expected in (
        ("repair stale order", ordered, [{**current, "sort_order": 2**53}], 10),
        ("skip unchanged row", ordered, [current], None),
        ("preserve existing order", config, [current], 10),
        ("default new row order", config, [], 2**53),
    ):
        publisher = TestPublisher(previous)
        publisher.store_qualification(desired, license_status)
        if expected is None:
            assert not publisher.commits, label
        else:
            assert len(publisher.commits) == 1, label
            operation = publisher.commits[0][0]
            assert operation["sql"].startswith("INSERT INTO qualifications("), label
            columns = operation["sql"].split("(", 1)[1].split(")", 1)[0].split(",")
            assert operation["params"][columns.index("sort_order")] == str(expected), label
    print("PASS: store_qualification sort_order regression tests (4 cases)")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("site_data", type=Path, nargs="?", default=ROOT / "site-data")
    parser.add_argument("--config", type=Path, default=ROOT / "config" / "qualifications")
    parser.add_argument("--license-registry", type=Path, default=ROOT / "license-registry.json")
    parser.add_argument("--qual")
    parser.add_argument("--session", type=int)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--self-test", action="store_true", help="run offline regression tests")
    args = parser.parse_args()
    if args.self_test:
        self_test()
        return
    if args.session is not None and (not args.qual or args.session < 1):
        parser.error("--session requires --qual and a positive session number")
    try:
        if args.dry_run:
            run(args)
        else:
            with (HERE / ".publish.lock").open("a") as lock:
                fcntl.flock(lock, fcntl.LOCK_EX)
                run(args)
    except (OSError, ValueError, KeyError, RuntimeError, ImportError) as exc:
        sys.exit(f"Publish failed: {exc}")


if __name__ == "__main__":
    main()
