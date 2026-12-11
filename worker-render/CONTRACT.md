# Worker描画移行 — 実装契約（2026-12-10 Ren決定: 最初から対応・全国家試験・効率化徹底）

設計正本: design-worker-rendering.md（R2回次バンドル正本＋D1薄い索引、判定分離、URL安定、
アカウントレス、JSなし可読、権利ゲート）＋ architecture-maintainability-2026-12-10.md（安い変更）。
本書は実装時の固定契約。逸脱は理由を REPORT に記録すること。

## 方式
- Astro 5 SSR + @astrojs/cloudflare@12.6.13（astro 5.18.2 と peer 適合）。output:'server'。
- 全ページ Worker 描画（ポータル/資格トップ/年度別/分野別/問題/検索/復習/データ/about/changelog/challenge）。
  静的アセットは CSS/JS/brand/vendor/共有OG のみ。1問1ファイル・1問1OG は廃止。
- テンプレート（.astro）と CSS は現行 V3 をそのまま使う（V4デザインは別トラック。分離可能に保つ）。

## Cloudflare 資源（作成済み）
- R2: `gashin-content`（非公開。図の gashin-assets とは別。grading を公開ドメインに置かないため）
- D1: `gashin-index`（uuid 4fe6bd8d-4b71-49b4-8526-6a3c1c8a8e78）
- Worker: staging は既存 `slophilia-gashin-staging`（dev.gashin.slophilia.com, Basic Auth）。
  公開プレースホルダー `slophilia-gashin` は触らない。
- Account/zone: set your own Cloudflare account and zone

## Bindings
- CONTENT: R2 gashin-content / INDEX: D1 gashin-index / ASSETS: static assets
- BASIC_USER (plain), BASIC_PASS (secret; 無ければ認証なし=公開形), SITE_ENV var ("staging"|"public"),
  NOINDEX var ("1" で全応答 X-Robots-Tag: noindex,nofollow)

## R2 キー
- content/{qual}/questions/{session}.json / content/{qual}/stimuli/{session}.json
- content/{qual}/index.json（資格別索引: run構成・コード検索の素材。現行 public/data 形を継承）
- grading/{qual}/{session}.json（判定。描画ハンドラは絶対に読まない。別モジュール）
- explanations/{qual}/{session}.json（解説回次バンドル。表示専用射影のみ）
- curricula/{qual}.json / curricula/{qual}-assignments.json
- meta/qualifications.json（registry一式）/ meta/coverage.json / meta/challenges.json

## D1 スキーマ（索引専用・再生成可能）
- qualifications(id PK, display_name, authority, url_slug, publication_status, license_status,
  planned_sessions_json, curriculum_json, sort_order)
- sessions(qual, session, status, question_count, published_count, revision, updated_at, PK(qual,session))
- questions(qid PK, qual, session, block, number, code, code_prefixed, has_figure,
  has_explanation, publication_status, revision)
- 権利ゲート: license_status が verified_permitted/verified_conditional 以外、または
  publication_status != published の資格はルーティング 404。

## データ層 API（src/lib/site.ts を async 化。名前は現行維持）
publishedQuals(env), registry(env,qual), publishedSessions(env,qual), missingSessions(...),
sessionQuestions(env,qual,session), sessionStimuli(...), curriculum(env,qual), challenges(env),
coverage(env), publishedCount(...), gradingExcludedCount(...) は D1 集計か publish 時に sessions へ焼く。
env は Astro.locals.runtime.env から渡す。モジュール内キャッシュ（isolate内）+ Cache API。

## エンドポイント（URL形は現行クライアント互換を原則）
- /data/{qual}/index.json, /data/{qual}/questions/{s}.json, /data/{qual}/stimuli/{s}.json
- /data/{qual}/grading/{s}.json（別ハンドラ。描画コードから import 禁止）
- /data/{qual}/explanations/{s}.json（回次バンドル。runner はこれを1回 fetch）
- /api/search?code=...（D1横断コード検索。codesearch.ts はこれを使う。ALL_QUALS ハードコード廃止）
- /api/health（資格数・問題数・revision サマリ）

## キャッシュと訂正
- HTML/バンドルは revision キー付き Cache API（キーURLに rev を含める）。訂正=バンドル差し替え+
  D1 revision+1 で次回描画から新版（Cache-Tag パージの Enterprise 依存を避ける）。Cache-Tag ヘッダも付ける。
- 認証チェックはキャッシュ参照より前（staging の共有キャッシュ漏洩防止）。
- 静的アセット: ハッシュ付き `/_astro/*` は immutable 長期。名前固定の `/og/*` `/brand/*` `/vendor/*` `favicon.ico` は短い max-age（1時間 + stale-while-revalidate 1日）。HTML は s-maxage 長期 + stale-while-revalidate。

## OG
- 共有OGのみ: /og/{qual}.jpg + /og/default.jpg。gen-ogp は資格分だけ生成。
  問題ページ og:image は資格共有画像。challenge も共有。

## publish パイプライン（VM実行、Python、surrogate認証）
- 入力: site-data（gen出力）+ config/qualifications + license-registry.json
- 変更バンドルのみ PUT（ハッシュ manifest で差分判定）、D1 upsert、変更回のみ revision+1。
- --qual / --session 部分実行。所要時間・オブジェクト数を必ず出力。
- 1問訂正の伝播時間（publish開始→staging反映確認）を実測できる形にする。

## 合格条件
- 判定漏洩 grep 0（描画HTMLサンプル全資格代表 + OG + 検索応答に正答情報なし）
- E2E同等: 演習（即時判定）/模試/検索/履歴/結果共有/報告リンク/解答だけ見る/◀▶
- 実測報告: アセットファイル数、R2オブジェクト数、D1行数、publish時間、訂正伝播時間、TTFB（staging、認証付き）
