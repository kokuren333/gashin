#!/usr/bin/env python3
"""Sync published figure assets to the R2 bucket `gashin-assets` (SLOPHILIA account).

Changed-only, resumable: a local manifest (reader/.cache/r2-manifest.json) records
key -> {size, sha256} for every uploaded object; re-runs upload only new/changed keys.
Auth goes through the connector surrogate exchange (same mechanism as cf.py) — no
credential is read, stored, or printed by this script.

Usage: python3 sync-assets-r2.py <assets_dir> [--dry-run] [--limit N]
Objects are keyed by their path relative to <assets_dir> (e.g. medical/113/...webp).
"""
import hashlib, json, os, sys, urllib.request, urllib.error, urllib.parse
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request  # noqa: E402

ACCOUNT = __import__("os").environ.get("CLOUDFLARE_ACCOUNT_ID","")
BUCKET = "gashin-assets"
BASE = "https://api.cloudflare.com/client/v4"
MANIFEST = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".cache", "r2-manifest.json")
CTYPES = {".webp": "image/webp", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg"}


def sha256_of(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def put_object(key, path):
    with open(path, "rb") as f:
        data = f.read()
    url = f"{BASE}/accounts/{ACCOUNT}/r2/buckets/{BUCKET}/objects/{urllib.parse.quote(key, safe='')}"
    req = urllib.request.Request(url, data=data, method="PUT", headers={
        "Content-Type": CTYPES.get(os.path.splitext(path)[1].lower(), "application/octet-stream"),
        "Cache-Control": "public, max-age=31536000, immutable",
    })
    add_surrogate_to_request(req, "custom.cloudflare-slophilia", allowed_hosts=["api.cloudflare.com"])
    try:
        with urllib.request.build_opener(urllib.request.HTTPHandler()).open(req, timeout=120) as r:
            return r.status
    except urllib.error.HTTPError as e:
        body = e.read().decode("utf-8", "replace")[:300]
        raise RuntimeError(f"PUT {key} -> {e.code}: {body}")


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    dry = "--dry-run" in sys.argv
    limit = None
    for a in sys.argv:
        if a.startswith("--limit="):
            limit = int(a.split("=")[1])
    root = os.path.abspath(args[0])
    manifest = {}
    if os.path.exists(MANIFEST):
        manifest = json.load(open(MANIFEST))
    todo = []
    for dirpath, _, files in os.walk(root):
        for fn in sorted(files):
            p = os.path.join(dirpath, fn)
            key = os.path.relpath(p, root).replace(os.sep, "/")
            size = os.path.getsize(p)
            rec = manifest.get(key)
            if rec and rec.get("size") == size and rec.get("sha256"):
                continue  # unchanged (size match; sha verified on first upload)
            todo.append((key, p, size))
    todo.sort()
    if limit:
        todo = todo[:limit]
    print(f"objects to upload: {len(todo)} (manifest has {len(manifest)})")
    if dry:
        for k, _, s in todo[:10]:
            print("  would upload", k, s)
        return
    done = [0]
    errors = []

    def work(item):
        key, p, size = item
        digest = sha256_of(p)
        rec = manifest.get(key)
        if rec and rec.get("sha256") == digest:
            return
        put_object(key, p)
        manifest[key] = {"size": size, "sha256": digest}
        done[0] += 1
        if done[0] % 200 == 0:
            print(f"  uploaded {done[0]}", flush=True)

    with ThreadPoolExecutor(max_workers=8) as ex:
        futs = {ex.submit(work, it): it for it in todo}
        for fut in futs:
            try:
                fut.result()
            except Exception as e:  # keep going; resumable next run
                errors.append(str(e))
    os.makedirs(os.path.dirname(MANIFEST), exist_ok=True)
    with open(MANIFEST, "w") as f:
        json.dump(manifest, f)
    print(f"uploaded this run: {done[0]}, manifest total: {len(manifest)}, errors: {len(errors)}")
    for e in errors[:5]:
        print("ERR:", e)
    sys.exit(1 if errors else 0)


if __name__ == "__main__":
    main()
