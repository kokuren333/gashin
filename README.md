# 臥薪嘗胆 (GASHIN) — open reproduction kit

Code to reproduce a free national-exam past-question practice site
(production: https://gashin.slophilia.com), covering MHLW medical qualifications
(physician, dentist, pharmacist, nurse, public-health nurse, midwife,
radiographer, clinical laboratory technologist, physical/occupational
therapist, registered dietitian).

**This repository contains code, schemas, synthetic template questions, and
setup docs only. It does NOT contain real exam questions, answers, figures,
knowledge files, or explanations.** Collect/regenerate content yourself under
each exam body's terms (see `CONTENT_LICENSE.md` and `docs/LICENSE_POLICY.md`).

## Architecture

```
official PDFs -> corpus (your collection, not in repo)
  -> config/ + curricula/ (qualification definitions, rights gate)
  -> explanations-production/ (concept -> KB -> explanation, gated)
  -> gen -> worker-render/publish.py -> Cloudflare R2 bundles + D1 index
  -> reader/ (Astro SSR Worker) -> your domain
```

Principles: data rich, system poor; canonical data is JSON files; R2/D1 are
regenerable distribution forms; accountless, history on-device; grading data
is separated from rendering so answers never leak into page HTML.

## Layout

| Path | What |
|---|---|
| `reader/` | Astro 5 SSR site (Glass/Calm themes, PWA, practice runner) |
| `worker-render/` | `publish.py` (data), `deploy.py` (Worker), D1 `schema.sql`, contract |
| `config/qualifications/` | Qualification definitions + JSON schema + rights gate fields |
| `curricula/` | Template only (real 出題基準 transcriptions not included) |
| `explanations-production/harness/` | Explanation generation harness (research/write/review lanes) |
| `schemas/` | Question / explanation / knowledge-file JSON schemas |
| `sample-data/` | Synthetic template questions + explanation (deterministic, for tests/agents) |
| `tests/` | Runnable tests (`python3 -m unittest discover -s tests`) |
| `docs/` | System/data inventory and content/license/evidence policies |
| `AGENTS.md` | Agent modification guide: map, invariants, extension points, verification |
| `SETUP.md` | Reproduction steps (Cloudflare Worker/R2/D1, env vars, publish flow) |

## Quick start

```sh
python3 -m unittest discover -s tests   # sanity
cd reader && npm install && npm run build
```

Full deployment: see `SETUP.md`.

## License

Code: Apache-2.0 (`LICENSE`). Content you collect is governed by the source
terms, not this license — see `CONTENT_LICENSE.md`. Brand assets (薪KUMA,
site name) are not licensed for reuse as your own brand.
