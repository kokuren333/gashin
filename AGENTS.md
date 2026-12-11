# AGENTS.md — modifying this repo (humans and agents)

## Architecture map
- `reader/src/pages/` — Astro SSR pages: top, about, changelog, sitemap,
  `[qual]/` (qualification top, sessions, fields, `q/[qid]`, search, review).
  Challenge pages are staging-only (env-gated, fail-closed).
- `reader/src/pages/data/[qual]/…` — JSON endpoints (index/questions/stimuli/
  grading/explanations); `/api/search`, `/api/health`.
- `reader/src/lib/` — `site.ts` data layer, `index-db.ts` D1, `bundle-response.ts`
  R2, `grading-handler.ts` (answer checking, isolated from rendering),
  `env.ts` gates, `render.ts`, `share.ts`, `ids.ts` (site origin, compact codes).
- `reader/src/client/` — practice runner, on-device history DB, Glass/Calm
  themes × light/dark, motion, share images, code search.
- `reader/scripts/` — site-data generation, OG/brand icon generation, verify scripts.
- `worker-render/` — `publish.py` (R2 bundles + D1 upsert + leak checks),
  `deploy.py` (Worker upload), `cloudflare_api.py`, `schema.sql`, `CONTRACT.md`.
- `config/qualifications/` — one JSON per qualification + `qualification.schema.json`.
- `explanations-production/harness/` — explanation pipeline orchestrators.
- `schemas/`, `sample-data/`, `tests/` — contracts and deterministic fixtures.

## Invariants (do not break)
1. **No answer leakage**: grading bundles are read only by the grading handler;
   question HTML/JSON must never contain answer keys. `publish.py` leak-key
   check must stay.
2. **Rights gate**: a qualification publishes only if its license is
   verified permitted/conditional AND status is published (checked in both
   publish and reader). Rights-unknown content never auto-publishes.
3. **Official text fidelity**: never silently correct official question text
   (misprints included); uncertainty is marked, never guessed. Kanji readings
   belong in explanations only.
4. **Explanation gate**: publish explanations only with unresolved S1=0 and
   S2a=0; figure questions require writer+reviewer to see the actual figure.
5. **No secrets in repo**: credentials via environment only (`.env.example`).
6. **Accountless**: history stays on-device; PWA service worker must not cache
   `/api/` or `/data/` (answers must not enter Cache Storage).
7. Responsive/usability first; verify at mobile (390px) and desktop widths.

## Where to change what
- New qualification: add `config/qualifications/<id>.json` (copy
  `_example-ipa-ap.json`), add curriculum, collect corpus, publish.
  Compact code prefix must be unique across configs.
- Themes/design: `reader/src/styles/` tokens + `reader/src/client/theme.ts`;
  Glass = liquid-glass, Calm = solid/muted. Keep `prefers-reduced-motion` off-switch.
- Question rendering: `reader/src/lib/render.ts` + `[qual]/q/[qid].astro`.
- Practice flow: `reader/src/client/runner.ts`; history: `reader/src/client/db.ts`.
- Data shape: `schemas/*.json` first, then generator (`reader/scripts/gen-site-data.mjs`),
  then `worker-render/publish.py` bundle layout, then reader data layer.
- Explanation pipeline: `explanations-production/harness/`; model lanes are
  env-selected (`RESEARCH_MODEL` etc.); provenance (`researchedBy`) is mandatory.
- Deployment/bindings: `worker-render/deploy.py`; D1 shape: `worker-render/schema.sql`.

## Extension points
- Content pipelines: any collector that emits schema-valid question JSON +
  anchors (source PDF name/SHA-256/pages) can feed publish.
- Explanation models: research/write/review lanes are interchangeable if the
  S1/S2a gate and provenance recording are preserved.
- New exam bodies: qualification config carries authority, naming, structure,
  license terms; non-integer sessions / descriptive answers are not yet supported.

## Verification commands
```sh
python3 -m unittest discover -s tests          # fixtures + schemas + configs
cd reader && npm install && npm run build      # site builds
python3 -m py_compile worker-render/*.py explanations-production/harness/*.py
```
Before deploy: staging first, check 401 unauthenticated, production 200,
`/api/health`, and grep question HTML for answer keys.
