#!/usr/bin/env python3
"""Verify deployed Reader routes and measure response timing without a browser."""
import argparse
import base64
from datetime import datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
import json
import urllib.error
import urllib.request
import os
import re
import sys
import time
from urllib.parse import urlencode, urlsplit

from publish import paper_short_label, qualification_configs

LEAK = re.compile(r'(?<![\w-])(?:answerLabels|answerValuePrinted|acceptedLabelSets|answerSequence|answerValue|'
                  r'excludedFromScoring|correctOnlyScored|multipleAnswersAccepted|optionExplanations|'
                  r'mark-ok|mark-ng)(?![\w-])|(?:&quot;|")\s*(?:grading|verdict)\s*(?:&quot;|")\s*:')
CONFIG_DIR = Path(__file__).resolve().parent.parent / "config" / "qualifications"


class Metadata(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.og = {}
        self.links = set()
        self.challenges = set()
        self.report_links = []

    def handle_starttag(self, tag, attributes):
        fields = dict(attributes)
        if tag == "meta" and fields.get("property", "").startswith("og:"):
            self.og[fields["property"]] = fields.get("content", "")
        if tag == "a":
            href = fields.get("href") or ""
            if re.fullmatch(r"/[a-z][a-z-]*/", href):
                self.links.add(href.strip("/"))
            if re.fullmatch(r"/challenge/[a-z0-9-]+/v\d+/", href):
                self.challenges.add(href)
            if "data-report" in fields:
                self.report_links.append(href)


class Verification:
    def __init__(self, base, user, password):
        self.base = urlsplit(base)
        if self.base.scheme not in {"http", "https"} or not self.base.hostname or self.base.path not in {"", "/"}:
            raise ValueError("Use an HTTP(S) base URL with no path")
        self.auth = ("Basic " + base64.b64encode(f"{user}:{password}".encode()).decode()) if password else None
        self.origin = f"{self.base.scheme}://{self.base.netloc}"
        # Honour http(s)_proxy from the environment (the VM egresses via a proxy);
        # do not follow redirects so status checks see the real response.
        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, *a, **k):
                return None
        self.opener = urllib.request.build_opener(NoRedirect())
        self.failures = 0

    def get(self, route, auth=True):
        # curl handles the VM egress proxy + chunked responses reliably.
        import subprocess
        cmd = ["curl", "-s", "--max-time", "30", "-A", "Mozilla/5.0 (gashin-verify)",
               "-D", "-", "-o", "-", "-w", "\n__TTFB__%{time_starttransfer}"]
        if auth and self.auth:
            cmd += ["-H", f"Authorization: {self.auth}"]
        cmd.append(self.origin + route)
        start = time.perf_counter()
        out = subprocess.run(cmd, capture_output=True, timeout=40).stdout
        ttfb = (time.perf_counter() - start) * 1000
        head, _, rest = out.partition(b"\r\n\r\n")
        # Skip proxy CONNECT response block if present.
        while head.startswith(b"HTTP/") and b"Connection Established" in head.split(b"\r\n")[0]:
            head, _, rest = rest.partition(b"\r\n\r\n")
        lines = head.decode(errors="replace").split("\r\n")
        status = int(lines[0].split()[1]) if lines and len(lines[0].split()) > 1 else 0
        headers = {}
        for line in lines[1:]:
            if ":" in line:
                k, v = line.split(":", 1)
                headers[k.strip().lower()] = v.strip()
        body, _, tail = rest.rpartition(b"\n__TTFB__")
        if tail:
            try:
                ttfb = float(tail.strip()) * 1000
            except ValueError:
                pass
        else:
            body = rest
        return status, headers, body, ttfb

    def check(self, condition, label):
        print(f"{'PASS' if condition else 'FAIL'} {label}")
        self.failures += not condition

    def json(self, path, public=False):
        status, headers, data, _ = self.get(path)
        self.check(status == 200 and headers.get("content-type", "").startswith("application/json"), f"{path} status={status}")
        if public:
            self.check(not LEAK.search(data.decode(errors="replace")), f"{path} answer leakage")
        return json.loads(data) if status == 200 else {}

    def page(self, route):
        status, headers, data, first = self.get(route)
        again, warm_headers, _, warm = self.get(route)
        self.check(status == again == 200, f"{route} status={status}/{again}")
        print(f"TTFB {route} first={first:.1f}ms ({headers.get('x-gashin-cache', 'unknown')}) "
              f"repeat={warm:.1f}ms ({warm_headers.get('x-gashin-cache', 'unknown')})")
        if self.auth:
            self.check(headers.get("x-robots-tag") == "noindex,nofollow", f"{route} noindex")
            unauthorized, unauth_headers, _, _ = self.get(route, auth=False)
            self.check(unauthorized == 401 and "www-authenticate" in unauth_headers, f"{route} unauthorized after warm")
        html = data.decode(errors="replace")
        self.check(not LEAK.search(html), f"{route} HTML answer leakage")
        parsed = Metadata()
        parsed.feed(html)
        self.check(not any(LEAK.search(value) for value in parsed.og.values()), f"{route} OG metadata answer leakage")
        return parsed


def run(args):
    configs = qualification_configs(args.config)
    verify = Verification(args.base_url, os.environ.get("GASHIN_STAGING_USER", "gashin"),
                          os.environ.get("GASHIN_STAGING_PASS"))
    portal = verify.page("/")
    health = verify.json("/api/health")
    counters = ("qualifications", "questions", "sessions", "revision", "maxSessionRevision")
    verify.check(health.get("ok") is True and all(isinstance(health.get(k), int) for k in counters),
                 "health counts and revision")
    if health.get("ok"):
        print("HEALTH " + " ".join(f"{key}={health[key]}" for key in counters if key in health))
    for route in ("/about/", "/changelog/"):
        verify.page(route)
    quals = args.qual or sorted(portal.links - {"about", "changelog", "challenge"})
    verify.check(bool(quals) and (bool(args.qual) or len(quals) == health.get("qualifications")),
                 f"qualification samples={len(quals)}")
    og_images = set()
    for challenge in sorted(portal.challenges):
        html = verify.page(challenge)
        image = urlsplit(html.og.get("og:image", "")).path
        verify.check(bool(re.fullmatch(r"/og/[a-z][a-z-]*\.jpg", image)), f"{challenge} shared OG path")
        if image:
            og_images.add(image)
    for qual in quals:
        for route in (f"/{qual}/", f"/{qual}/sessions/", f"/{qual}/fields/", f"/{qual}/review/",
                      f"/{qual}/search/", f"/{qual}/data/"):
            verify.page(route)
        index = verify.json(f"/data/{qual}/index.json", public=True)
        rows = index.get("questions", [])
        verify.check(bool(rows), f"{qual} has sample questions")
        if not rows:
            continue
        samples = [rows[i] for i in sorted({k * (len(rows) - 1) // max(1, args.samples - 1) for k in range(args.samples)})]
        for row in samples:
            qid = row["id"]
            page = verify.page(f"/{qual}/q/{qid.removeprefix(qual + '-')}/")
            verify.check(f"https://report.gashin.slophilia.com/?q={qid}" in page.report_links,
                         f"{qid} report link")
            image = urlsplit(page.og.get("og:image", "")).path
            verify.check(image in {f"/og/{qual}.jpg", "/og/default.jpg"}, f"{qid} shared OG path")
            if image:
                og_images.add(image)
            s = row["s"]
            base = f"/data/{qual}"
            questions = verify.json(f"{base}/questions/{s}.json", public=True).get("questions", [])
            verify.check(any(q["id"] == qid for q in questions), f"{qid} in question bundle")
            stimuli = verify.json(f"{base}/stimuli/{s}.json", public=True)
            verify.check(isinstance(stimuli.get("stimuli"), dict), f"{qual}/{s} stimulus map")
            grading = verify.json(f"{base}/grading/{s}.json").get("questions", {})
            verify.check(qid in grading and isinstance(grading[qid].get("grading"), dict), f"{qid} official grading")
            explanations = verify.json(f"{base}/explanations/{s}.json").get("explanations")
            verify.check(isinstance(explanations, dict) and bool(row.get("e")) == (qid in explanations),
                         f"{qid} explanation flag matches bundle")
            label = paper_short_label(configs.get(qual, {}), row["b"])
            query = urlencode({"code": f"{s}{label}{row['n']}", "qual": qual})
            search = verify.json(f"/api/search?{query}", public=True)
            verify.check(any(hit["id"] == qid for hit in search.get("hits", [])), f"{qid} searchable")
    for image in sorted(og_images):
        status, headers, body, _ = verify.get(image)
        verify.check(status == 200 and headers.get("content-type", "").startswith("image/jpeg")
                     and body.startswith(b"\xff\xd8"), f"{image} serves a shared JPEG")
    for route in ("/unpublished-sample/", "/data/unpublished-sample/index.json",
                  "/data/unpublished-sample/grading/1.json"):
        verify.check(verify.get(route)[0] == 404, f"{route} rights gate")
    if verify.auth:
        for route in ("/api/health", "/favicon.ico"):
            verify.check(verify.get(route, auth=False)[0] == 401, f"{route} unauthorized")
    return verify.failures


def correction(args):
    verify = Verification(args.base_url, os.environ.get("GASHIN_STAGING_USER", "gashin"),
                          os.environ.get("GASHIN_STAGING_PASS"))
    deadline = time.monotonic() + args.timeout
    while True:
        status, _, answer, _ = verify.get(args.correction_path)
        if status == 200 and args.expect.encode() in answer:
            now = datetime.now(timezone.utc)
            duration = (now - datetime.fromisoformat(args.publish_started)).total_seconds()
            print(f"PASS correction visible route={args.correction_path} elapsed_seconds={duration:.3f}")
            return 0
        if time.monotonic() >= deadline:
            print(f"FAIL correction at {args.correction_path} did not appear within {args.timeout}s")
            return 1
        time.sleep(1)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base_url")
    parser.add_argument("--config", type=Path, default=CONFIG_DIR)
    parser.add_argument("--qual", action="append", help="Sample only this qualification, repeatable")
    parser.add_argument("--samples", type=int, default=2, help="Questions per qualification")
    parser.add_argument("--correction-path", help="Poll this unchanged URL in correction mode")
    parser.add_argument("--expect", help="New response text expected in correction mode")
    parser.add_argument("--publish-started", help="Timezone-aware started_at_utc from publish.py")
    parser.add_argument("--timeout", type=int, default=60)
    args = parser.parse_args()
    if args.samples < 1 or args.timeout < 1:
        parser.error("Sample count and timeout must be positive")
    if args.correction_path:
        if not args.correction_path.startswith("/") or not args.expect or not args.publish_started:
            parser.error("Correction mode requires a path, --expect, and --publish-started")
    try:
        return 1 if (correction(args) if args.correction_path else run(args)) else 0
    except (OSError, ValueError, KeyError) as exc:
        print(f"FAIL {exc}")
        return 1


if __name__ == "__main__":
    sys.exit(main())
