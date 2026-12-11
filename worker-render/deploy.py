#!/usr/bin/env python3
"""Upload an Astro Cloudflare build to the staging or production Worker.

--target staging (default): slophilia-gashin-staging, Basic Auth, NOINDEX=1.
--target public: slophilia-gashin (gashin.slophilia.com), no auth, NOINDEX=0,
SITE_ENV=public (challenge section hidden). Launch approved Ren 2026-12-11 01:41 JST.
"""
import argparse
import base64
from hashlib import sha256
import mimetypes
import os
from pathlib import Path
import re
import sys
import uuid

from cloudflare_api import BUCKET, DATABASE, encode, request

SCRIPTS = {"staging": "slophilia-gashin-staging", "public": "slophilia-gashin"}
DIST = Path(__file__).resolve().parent.parent / "reader" / "dist"


def multipart(parts):
    boundary = uuid.uuid4().hex
    data = []
    for name, filename, content_type, body in parts:
        if not re.fullmatch(r"[A-Za-z0-9_@./-]+", name):
            raise ValueError(f"Invalid multipart part name: {name}")
        disposition = f'Content-Disposition: form-data; name="{name}"'
        if filename:
            disposition += f'; filename="{filename}"'
        data.extend([f"--{boundary}\r\n{disposition}\r\nContent-Type: {content_type}\r\n\r\n".encode(),
                     body, b"\r\n"])
    data.append(f"--{boundary}--\r\n".encode())
    return b"".join(data), f"multipart/form-data; boundary={boundary}"


def static_asset(name):
    if name in {"manifest.webmanifest", "sw.js", "offline.html"}:
        return True
    if name == "favicon.ico" or name.startswith(("_astro/", "brand/", "vendor/")):
        return Path(name).suffix.lower() in {".js", ".css", ".png", ".webp", ".svg", ".jpg", ".jpeg",
                                                 ".ico", ".woff", ".woff2", ".ttf", ".otf", ".avif"}
    return re.fullmatch(r"og/[a-z][a-z-]*\.jpg", name) is not None


def plan(dist):
    worker = dist / "_worker.js"
    modules = {file.relative_to(worker).as_posix(): file.read_bytes()
               for file in sorted(worker.rglob("*")) if file.is_file() and file.suffix in {".mjs", ".js"}}
    if "index.js" not in modules:
        raise ValueError(f"Missing Astro Worker entry: {worker / 'index.js'}")
    manifest = {}
    assets = {}
    for file in sorted(dist.rglob("*")):
        name = file.relative_to(dist).as_posix()
        if not file.is_file() or not static_asset(name):
            continue
        data = file.read_bytes()
        # Include the extension so files served with different MIME types do not collide.
        asset_hash = sha256(file.suffix.lower().encode() + b"\0" + data).hexdigest()[:32]
        manifest[f"/{name}"] = {"hash": asset_hash, "size": len(data)}
        mime = mimetypes.guess_type(name)[0] or "application/octet-stream"
        assets[asset_hash] = (mime, data)
    build_id = sha256(encode({name: sha256(data).hexdigest() for name, data in modules.items()})).hexdigest()
    return modules, manifest, assets, build_id


def upload_assets(script_path, manifest, assets):
    session = request("POST", f"{script_path}/assets-upload-session", encode({"manifest": manifest}))
    token = session["jwt"]
    completion = token
    buckets = session.get("buckets", [])
    for index, bucket in enumerate(buckets):
        parts = [(key, key, assets[key][0], base64.b64encode(assets[key][1])) for key in bucket]
        body, content_type = multipart(parts)
        result = request("POST", "/workers/assets/upload?base64=true", body, content_type, token=token)
        if index == len(buckets) - 1:
            completion = (result or {}).get("jwt")
            if not completion:
                raise RuntimeError("Asset upload did not return a completion token")
    return completion


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--dist", type=Path, default=DIST)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--target", choices=sorted(SCRIPTS), default="staging")
    args = parser.parse_args()
    script = SCRIPTS[args.target]
    script_path = f"/workers/scripts/{script}"
    try:
        modules, manifest, assets, build_id = plan(args.dist)
        print(f"{'DRY RUN' if args.dry_run else 'PLAN'} target={args.target} script={script} main=index.js "
              f"worker_modules={len(modules)} worker_bytes={sum(map(len, modules.values()))} "
              f"asset_paths={len(manifest)} unique_assets={len(assets)} asset_bytes={sum(m['size'] for m in manifest.values())} "
              f"build_revision={build_id[:16]}")
        if args.target == "staging":
            print("Bindings: CONTENT, INDEX, ASSETS, BASIC_USER, BASIC_PASS (secret), SITE_ENV=staging, NOINDEX=1, BUILD_REVISION")
        else:
            print("Bindings: CONTENT, INDEX, ASSETS, SITE_ENV=public, NOINDEX=0, BUILD_REVISION (no Basic Auth)")
        if args.dry_run:
            return
        bindings = [
            {"name": "CONTENT", "type": "r2_bucket", "bucket_name": BUCKET},
            {"name": "INDEX", "type": "d1", "id": DATABASE},
            {"name": "ASSETS", "type": "assets"},
        ]
        if args.target == "staging":
            password = os.environ.get("GASHIN_STAGING_PASS")
            if not password:
                raise ValueError("Set GASHIN_STAGING_PASS for the staging deployment")
            auth_user = os.environ.get("GASHIN_STAGING_USER", "gashin")
            if not auth_user or ":" in auth_user:
                raise ValueError("GASHIN_STAGING_USER must be a nonempty Basic Auth username without a colon")
            bindings += [
                {"name": "BASIC_USER", "type": "plain_text", "text": auth_user},
                {"name": "BASIC_PASS", "type": "secret_text", "text": password},
                {"name": "SITE_ENV", "type": "plain_text", "text": "staging"},
                {"name": "NOINDEX", "type": "plain_text", "text": "1"},
            ]
        else:
            bindings += [
                {"name": "SITE_ENV", "type": "plain_text", "text": "public"},
                {"name": "NOINDEX", "type": "plain_text", "text": "0"},
            ]
        bindings.append({"name": "BUILD_REVISION", "type": "plain_text", "text": build_id})
        jwt = upload_assets(script_path, manifest, assets)
        metadata = {
            "main_module": "index.js",
            "compatibility_date": "2026-01-16",
            "assets": {"jwt": jwt, "config": {"run_worker_first": True, "html_handling": "none"}},
            "bindings": bindings,
        }
        parts = [("metadata", None, "application/json", encode(metadata))]
        parts.extend((name, name, "application/javascript+module", data) for name, data in modules.items())
        body, content_type = multipart(parts)
        request("PUT", script_path, body, content_type)
        print(f"DEPLOYED {script} target={args.target}")
    except (OSError, ValueError, KeyError, RuntimeError, ImportError) as exc:
        sys.exit(f"Deploy failed: {exc}")


if __name__ == "__main__":
    main()
