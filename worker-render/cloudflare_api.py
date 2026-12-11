import os
"""Cloudflare transport shared by the VM-side publish and deploy scripts."""
import json
import sys
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ACCOUNT = os.environ.get("CLOUDFLARE_ACCOUNT_ID","")  # set in your environment
DATABASE = "4fe6bd8d-4b71-49b4-8526-6a3c1c8a8e78"
BUCKET = "gashin-content"
BASE = "https://api.cloudflare.com/client/v4"


def encode(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()


def request(method, path, body=None, content_type="application/json", token=None, raw=False):
    req = Request(f"{BASE}/accounts/{ACCOUNT}{path}", data=body, method=method,
                  headers={"Content-Type": content_type})
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    else:
        sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
        from dynamic_credentials import add_surrogate_to_request
        add_surrogate_to_request(req, "custom.cloudflare-slophilia", allowed_hosts=["api.cloudflare.com"])
    try:
        with urlopen(req, timeout=120) as response:
            payload = response.read()
    except HTTPError as exc:
        raise RuntimeError(f"Cloudflare {method} {path} returned HTTP {exc.code}") from None
    if raw:
        return payload
    if not payload:
        return None
    result = json.loads(payload)
    if not result.get("success"):
        raise RuntimeError(f"Cloudflare {method} {path} rejected the request")
    return result.get("result")


def statement(sql, *params):
    return {"sql": sql, "params": [str(p) if p is not None else None for p in params]}


def d1(*statements):
    payload = statements[0] if len(statements) == 1 else {"batch": statements}
    results = request("POST", f"/d1/database/{DATABASE}/query", encode(payload))
    if not results or any(not r.get("success") for r in results):
        raise RuntimeError("D1 rejected one or more statements")
    return results
