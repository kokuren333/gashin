#!/usr/bin/env python3
"""Exercise publish against SQLite and an in-memory bucket, then emit a local Worker seed."""
import argparse
from contextlib import redirect_stdout
import io
import json
from pathlib import Path
import sqlite3
from urllib.parse import unquote

import publish


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("site_data", type=Path)
    parser.add_argument("seed", type=Path)
    args = parser.parse_args()
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    objects = {}
    puts = []

    def local_d1(*statements):
        with db:
            results = []
            for statement in statements:
                sql, params = statement["sql"], statement["params"]
                if sql.startswith("CREATE TABLE"):
                    db.executescript(sql)
                    results.append({"results": []})
                else:
                    rows = db.execute(sql, params).fetchall()
                    results.append({"results": [dict(row) for row in rows]})
            return results

    def local_request(method, path, data=None, **kwargs):
        key = unquote(path.split("/objects/", 1)[1])
        if method == "GET":
            return objects[key]
        assert method == "PUT" and kwargs["raw"]
        objects[key] = data
        puts.append(key)

    publish.d1 = local_d1
    publish.request = local_request
    config = argparse.Namespace(site_data=args.site_data, config=publish.ROOT / "config/qualifications",
                                license_registry=publish.ROOT / "license-registry.json",
                                qual=None, session=None, dry_run=False)
    publish.run(config)
    assert puts and len(puts) == len(objects)
    initial = db.execute("SELECT qual,session,revision FROM sessions ORDER BY qual,session").fetchall()
    before = len(puts)
    publish.run(config)
    assert len(puts) == before
    assert initial == db.execute("SELECT qual,session,revision FROM sessions ORDER BY qual,session").fetchall()
    med = publish.read(publish.ROOT / "config/qualifications/medical.json")
    pha = publish.read(publish.ROOT / "config/qualifications/pharmacist.json")
    assert publish.question_codes("medical-120-B-047", med) == ("120B47", "医120B47")
    assert publish.question_codes("pharmacist-102-jissen-201", pha) == ("102実践201", "薬102実践201")
    session = db.execute("SELECT qual,session,revision FROM sessions WHERE status='published' LIMIT 1").fetchone()
    qual, number, revision = session
    source = args.site_data / qual / "questions" / f"{number}.json"
    original_read = publish.read

    def corrected_read(path, *defaults):
        result = original_read(path, *defaults)
        if path == source:
            result["questions"][0]["content"].insert(0, {"type": "paragraph", "text": "Local correction smoke marker"})
        return result

    args.seed.write_bytes(publish.encode({
        "objects": {key: json.loads(data) for key, data in objects.items()},
        "tables": {table: [dict(row) for row in db.execute(f"SELECT * FROM {table}")]
                   for table in ("qualifications", "sessions", "questions", "revisions")},
    }))
    publish.read = corrected_read
    config.qual, config.session = qual, number
    output = io.StringIO()
    with redirect_stdout(output):
        publish.run(config)
    corrected_key = f"content/{qual}/questions/{number}.json"
    assert puts[before:] == [corrected_key], puts[before:]
    assert db.execute("SELECT revision FROM sessions WHERE qual=? AND session=?", (qual, number)).fetchone()[0] == revision + 1
    print(output.getvalue().strip())
    print("PASS SQLite publisher initial, no-op rerun, partial correction, exactly one changed R2 PUT, revision increment")


if __name__ == "__main__":
    main()
