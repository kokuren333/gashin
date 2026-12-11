# 臥薪嘗胆 システムとデータ構造

2026-12-11 14:57 JST 時点の実ファイル棚卸し。数値は同日実測（LEDGER.md 末尾）。

## 全体像

```
公式PDF（厚労省等）
  → corpus/（転記・正答・図、Golden 104回）
  → config/ + curricula/（資格定義・出題基準）
  → explanations-production/（概念クラスタ→KB→解説、ゲート通過分のみ）
  → gen（site-data生成）→ worker-render/publish.py
  → Cloudflare R2（バンドル）+ D1（薄い索引）
  → reader/（Astro SSR Worker）が描画
  → https://gashin.slophilia.com
```

原則：**データは豊かに、システムは貧弱に**。正本はVM上のJSONファイル群で、R2/D1は再生成可能な配布形。アカウントレス、履歴は端末内。

## リポジトリ配置（VM `~/workspace/gashin/`、git main・リモートなし）

| パス | 内容 |
|---|---|
| `LEDGER.md` | 作業台帳。デプロイ前に末尾確認必須 |
| `corpus/` | 問題コーパス正本（下記） |
| `config/qualifications/*.json` | 資格定義11件＋`_example-ipa-ap.json`＋`qualification.schema.json` |
| `config/rights-exceptions/` | 図等の権利例外 |
| `curricula/` | 出題基準11資格分（医師は `curricula/medical/r6-full.json`＋割当 `assignments-full.json`） |
| `explanations/` | 公開可能解説の正本 `explanations/medical/<回>/<問題ID>.json` |
| `explanations-production/` | 解説量産（概念・KB・ハーネス・quarantine） |
| `reader/` | サイト本体（Astro 5 SSR） |
| `worker-render/` | `publish.py`（データ公開）・`deploy.py`（Worker配置）・`schema.sql`（D1）・`CONTRACT.md` |
| `muse-lane/wave*/` | Muse調査レーンのKB原本・claim |
| `kb-samples/` `kb-list-2026-12-11.md` | KBサンプル・一覧 |
| `*.md`（ルート） | ポリシー（CONTENT/LICENSE/EVIDENCE/RELEASE_GATE）と各種レポート |
| `design-*-shots/` | デザイン検証スクショ |

## 問題データ（corpus/）

- `corpus/raw/`：公式PDF原本＋取得マニフェスト
- `corpus/parsed/<資格>/<回>/`：転記JSON。`all-400.json`（全問）・`block-{A..}.json`・`quarantine.json`・`reconcile-report.json`
- `corpus/answers/<資格>-<回>.json`：正答表パース結果（124ファイル、歯科衛生士含む）
- `corpus/assets/`：抽出図（印刷版の見た目が正、公開はWebP）
- `corpus/golden/<資格>-<回>-manifest.json`：**Golden 104回**の確定マニフェスト（counts / files / knownGaps / verificationPerformed）

問題JSONスキーマ（schemaVersion 1.1、例 `corpus/parsed/medical/120/all-400.json`）：

```jsonc
{
  "examId": "medical", "session": 120, "questionCount": 400,
  "questions": [{
    "id": "medical-120-A-001",          // 資格-回-ブロック-番号
    "block": "A", "number": 1,
    "content": [{"type": "paragraph", "text": "胃癌に伴う…"}],  // 段落・表・図参照・強調span
    "options": [{"label": "a", "blocks": [{"type": "paragraph", "text": "緊急手術"}]}],
    "response": {"type": "choice", "selectCount": 1},
    "grading": {"type": "exact_set", "answerLabels": ["a"]},     // 採点（描画側に渡さない）
    "anchor": {"sourcePdfName": "…", "sourcePdfSha256": "…", "startPage": 7, "endPage": 7},
    "publicationStatus": "parsed", "uncertainties": [], "printNotes": [], "revision": 1
  }]
}
```

- 公式文は無言修正しない（誤植含む）。不確実は `[?]`／uncertainties に記録し推測しない
- 採点取扱い（採点除外・複数正解）は answers 側 `treatment` に別紙マージ
- 規模：11資格・104回・公開24,555問（正答パース24,737問）。管理栄養士は正答表未入手回が採点保留、歯科衛生士は公式問題出典なしで保留（公開対象外）

## 資格定義と出題基準

`config/qualifications/medical.json`（schemaVersion 2.0）の主な項目：id / displayName / authority / urlSlug / publicationStatus / sessions / curriculum（ファイル＋版）/ license（商用・再配布・加工可否、出典、確認日）/ naming（第{n}回・ブロック名）/ structure・papers / attribution テンプレート / compactCode（接頭辞「医」＋`120B47`形式）/ sessionEntries / category（医療系等）/ sortOrder。

- 権利ゲート：license が verified_permitted / verified_conditional 以外、または publicationStatus != published の資格は公開404（publish.py と reader 側で二重判定）
- curricula：出題基準の構造化転記（roots/areas の木構造、出典PDFのURL＋sha256付き）。問題→中項目の割当は assignments ファイル。医師は4,100問全件割当済み

## 解説データ

### 概念クラスタ `explanations-production/medical/concepts/<分野>.json`
問題を知識単位（疾患・病態・手技・制度）に束ねたもの。1概念1〜8問目安・統合上限12問、全問題を重複なく割当（決定論検証）。現在1,694概念・4,062問クラスタ済み（残り端数38問）。

### 知識ファイル（KB）`explanations-production/medical/knowledge/<conceptId>.json`（667件）
```jsonc
{
  "conceptId": "syphilis", "nameJa": "梅毒", "nameEn": "Syphilis",
  "questionIds": ["medical-111-E-066", …],
  "sections": [{"type": "definition", "title": "定義・届出", "statements": [
    {"text": "…", "riskLevel": "low|medium|high", "sourceIds": ["S1", "S2"]}]}],
  "contrastNotes": [{"topic": "軟性下疳", "points": "…", "sourceIds": ["S5"]}],
  "eraConsiderations": ["出題時点と現行ガイドラインの差…"],
  "sources": [{"id": "S1", "title": "…", "publisher": "…", "url": "…", "kind": "society", "points": "…"}],
  "optionCoverage": [{"questionId": "…", "label": "a", "discriminator": "判別事実", "sourceIds": ["S1"]}],
  "searchAttempts": [{"topic": "…", "queries": ["…"], "result": "見つからなかった…"}],
  "researchedBy": "haiku (claude -p, ai-server; interim 2026-12-11)",
  "researchedAt": "2026-12-11", "verificationState": "AI調査（…）"
}
```
調査モデルは provenance（researchedBy）に必ず記録。Luna／Hydrogen／Haiku／Muse が混在。

### 解説JSON `explanations/medical/<回>/<問題ID>.json`
読者向け射影（publish.py の EXPLANATION 定義）：`questionId / summary（≲80字）/ keyPoints（≤3）/ optionExplanations[{label, verdict, explanation, sourceIds}] / aiAdvice / yomimono / tables（SVG図）/ eraNote`。内部用に knowledgeGaps。制作工程言及・内部出典IDは読者本文に出さない（バリデータで検査）。

### 生産工程（B方式）
分野分類→中項目分類→概念クラスタ→知識調査→事前監査→知識補修→執筆→全量査読→差分修正（最大2回）→決定論検証→公開可能JSON。**ゲート：未解消S1=0かつS2a=0**。失敗は `explanations-production/quarantine/` に隔離し公開しない。
現在のレーン：Haiku調査→Sonnet執筆→Opus査読（ai-server）と Muse調査→Sonnet執筆→Opus査読。標準形は Luna調査×Sonnet執筆×Sol査読（Codex枠復帰12/17待ち）。

## サイトシステム（reader/）

- Astro 5.18.2 SSR（`output: 'server'`）＋ @astrojs/cloudflare 12.6.13。依存は astro / adapter / katex / sharp のみ
- ページ：`src/pages/`（トップ、about、changelog、sitemap.xml、`[qual]/` 配下に資格トップ・sessions・fields・q/[qid]・search・review、challenge は staging のみ）
- データエンドポイント：`src/pages/data/[qual]/{index,questions,stimuli,grading,explanations}/…json.ts`、`/api/search`（D1横断コード検索）、`/api/health`
- `src/lib/`：site.ts（データ層）・index-db.ts（D1）・bundle-response.ts（R2）・grading-handler.ts（判定専用、描画コードから分離）・env.ts（challengeゲート等）・render.ts・share.ts
- `src/client/`：runner.ts（演習）・db.ts（端末内履歴）・theme.ts（Glass/Calm×light/dark）・motion*.ts・shareimage.ts・codesearch.ts
- PWA：manifest＋service worker（`/api/`・`/data/` はキャッシュしない＝正答が Cache Storage に入らない）
- CSP・セキュリティヘッダ適用済み。OGは資格共有画像のみ（`/og/{qual}.jpg`）

## 配布形（Cloudflare、SLOPHILIA専用アカウント）

- **R2 `gashin-content`**（非公開）：回次バンドル
  - `content/{qual}/questions/{session}.json` / `stimuli/{session}.json` / `index.json`
  - `grading/{qual}/{session}.json`（判定。描画ハンドラは読まない）
  - `explanations/{qual}/{session}.json`（表示専用射影のみ）
  - `curricula/{qual}.json` / `{qual}-assignments.json`、`meta/qualifications.json` / `coverage.json` / `challenges.json`
- **D1 `gashin-index`**（薄い索引、再生成可能。`worker-render/schema.sql`）：qualifications / sessions / questions（qid・code・code_prefixed・has_figure・has_explanation）/ revisions / object_manifest / session_manifest
- **R2 `gashin-assets`**：図アセット（assets.gashin.slophilia.com、エッジTTL 7日）
- Worker：本番 `slophilia-gashin`、staging `slophilia-gashin-staging`。報告用 Worker＋KV（10/IP/時レート制限）
- キャッシュ：revisionキー付き Cache API。訂正＝バンドル差し替え＋D1 revision+1

## 公開・配置フロー

1. データ公開：gen（site-data生成、gradingMismatch検査）→ `worker-render/publish.py`（変更バンドルのみPUT、D1 upsert、権利ゲート・正答漏洩キー検査 LEAK_KEYS）
2. コード配置：`reader/` ビルド → `worker-render/deploy.py --target staging|public`
3. 解説は毎時autopublish（cron `gashin-explanation-autopublish-hourly`、毎時:56頃）で staging/本番共通ストアへ反映
4. バックアップ：週次 Drive（400MB分割、3世代）

## ai-server側

- `~/gashin-explain-prod/{input,work,output,harness}`：解説量産の実行場。KB・解説の生成物はここで生まれ、VMへ同期して正本化（`explanations-production/harness/sync_output.sh`）
- ハーネス：`orchestrator.py`（標準）・`interim_orchestrator.py`／`interim_chain.py`（暫定レーン、クォータ確認付き自動チェーン）・`prepare_input.py`
- systemd user unit `gashin-explain-interim` 等で常駐。図は既存 `~/gashin-reader/corpus/assets/medical` 参照

## URL

- 本番：https://gashin.slophilia.com（認証なし、challenge非表示）
- staging：https://dev.gashin.slophilia.com（Basic Auth、noindex、challenge有）
- assets：https://assets.gashin.slophilia.com ／ 報告：https://report.gashin.slophilia.com
- sitemap：https://gashin.slophilia.com/sitemap.xml

## 現在の規模（2026-12-11）

- 資格11・回104・公開問題24,555問
- 医師解説：本番公開1,548問（13:56）／生成1,804問（14:52）／確定KB667件。医師4,100問中
- 費用：Workers Paid 月$5程度、予算アラート$10/$25
