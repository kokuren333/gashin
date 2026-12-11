# Setup / reproduction

## Prerequisites
- Node.js (for `reader/`), Python 3 (publish/deploy/harness)
- A Cloudflare account with Workers, R2, D1 (Workers Paid recommended)

## Cloudflare resources to create
1. R2 bucket `gashin-content` (private): question/grading/explanation bundles.
2. R2 bucket `gashin-assets`: figure assets (serve via your assets subdomain).
3. D1 database `gashin-index`; apply `worker-render/schema.sql`.
4. Worker bindings (see `worker-render/deploy.py`): `CONTENT` (R2), `INDEX`
   (D1), `ASSETS` (R2), vars `SITE_ENV`, `NOINDEX`, `BUILD_REVISION`,
   optional staging Basic Auth secrets `BASIC_USER` / `BASIC_PASS`.

## Environment variables
Copy `.env.example`; never commit real values.
- `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` (Workers/R2/D1 edit)
- `GASHIN_STAGING_USER`, `GASHIN_STAGING_PASS` (staging Basic Auth)
- `GASHIN_BASE`, `GASHIN_ASSET_ROOT`, `GASHIN_EXPLAIN_ROOT` (harness paths)

Replace production hostnames (`gashin.slophilia.com`,
`assets.gashin.slophilia.com`, `report.gashin.slophilia.com`) in
`reader/astro.config.mjs`, `reader/src/lib/ids.ts`, `reader/src/lib/http.ts`
(CSP), and report links with your own domains.

## Content (not in this repo)
1. Collect official past-exam PDFs from the exam body; record source URL,
   capture date, and SHA-256 per document. Check redistribution terms first
   (`docs/LICENSE_POLICY.md`); MHLW content is PDL 1.0 with attribution, but
   third-party figures (patient photos, paper figures) are excluded.
2. Transcribe to the question JSON schema (`schemas/question.schema.json`),
   verbatim — never silently correct official text; mark uncertainty.
3. Add/adjust a qualification config (`config/qualifications/*.json`,
   schema alongside); rights gate blocks publishing unless license is
   verified permitted/conditional and status is published.
4. Generate explanations with `explanations-production/harness/` (concept
   clustering -> knowledge file -> preaudit -> writing -> review; publish
   only when unresolved S1=0 and S2a=0). Record the research model in
   `researchedBy` provenance.

## Publish flow
```sh
cd reader && npm install && npm run gen && npm run build
python3 worker-render/publish.py <site-data-dir> [--qual medical]
python3 worker-render/deploy.py --target staging   # verify first
python3 worker-render/deploy.py --target public
```
`publish.py` uploads changed bundles to R2, upserts the D1 index, and runs
rights-gate + answer-leak key checks. Verify: staging returns 401 unauthenticated,
production pages 200, `/api/health` ok, no answer keys in question HTML.

## Tests
```sh
python3 -m unittest discover -s tests
```
