# 資格設定 v2

`config/qualifications/{id}.json` を資格ごとの設定とし、`qualification.schema.json` で形を定義する。v1 と
v2 を検証できる。v2 の追加項目は省略可能で、既存の整数回方式はそのまま使える。
`_example-ipa-ap.json` は年度・期制と実施機関別の出典表示を試せる記入例。

## 資格と公開範囲

| 項目 | 意味・省略時の扱い |
|---|---|
| `schemaVersion` | 既存は `"1.0"`、v2 設定は `"2.0"`。問題データのスキーマバージョンとは別。 |
| `id`, `urlSlug` | 小文字英字で始まる英字・ハイフンの識別子。通常はファイル名・ID・スラッグを一致させる。先頭が `_` のファイルはファイル名と ID の一致を免除する。 |
| `displayName`, `authority` | 正式な資格・試験名と出典の実施機関名。 |
| `publicationStatus` | `published` は公開候補。 `withheld` / `planned` は未公開。 `example` と先頭が `_` のファイルは配布用データ・公開処理・OGP・Reader 生成モジュールの対象外。 |
| `sessions`, `plannedSessions` | 公開対象の整数回と収集対象の全整数回。公開には Golden・正答・権利などの各ゲートも必要。 |
| `shortName`, `sortOrder`, `category` | 収録範囲の短縮表示名、表示順、表示カテゴリ。`shortName` の省略時は正式名。 |
| `licenseRegistryId` | `license-registry.json` の `qualification_id`。省略時は `id`。 |
| `curriculum` | 分類がなければ `null`。定義時は `file`（分類表）、`versionLabel`（版名）、必要に応じて `assignmentsFile`（割当）、`isCurrent`（現行版）、`partial`（部分版）。 |
| `rightsExceptionsFile` | 図などの権利例外ファイルへのルート相対パス。対象がない場合は `null`。 |
| `deploymentMode` | 既存設定との互換用。現行設定では `"A"`。 |

## 資格の表示順

`sortOrder` は明示し、10 刻みで割り当てる。看板資格の医師は `10` とし、常に先頭に置く。
カテゴリの表示順は 医療系 → 情報系 → 電気・無線 → 不動産・建設 → その他。
新規資格には `sortOrder` と `category` の両方を必ず設定する。
公開処理は実行のたびに D1 の `sort_order` を設定の `sortOrder` にそろえる。
`sortOrder` を省略した場合も既存資格の `sort_order` を維持し、新規行に限り既定値の `2**53` を使う。

## 表示・検索

| 項目 | 意味・省略時の扱い |
|---|---|
| `naming.sessionTemplate` | `{n}` に整数回などの識別値を入れる表示テンプレート。既定は `第{n}回`。 |
| `naming.sessionUnit`, `sessionGroupLabel`, `bookletLabel`, `blockKind` | 「N回分／この回」「年度別」「冊子」「ブロックごと」の用語。既定は `回`、`年度別`、`冊子`、通常は `ブロック`。 |
| `naming.blockLabels`, `blockTitles` | 区分 ID ごとのラベルと演習タイトル。ラベルは同じ区分の `papers[].label` と一致させる。タイトルは「Aブロック」「必須問題」のような形を指定できる。省略時は Reader の既定表示。 |
| `structure.blocks` | `{id, label}` の一覧。`papers` と併記するときは区分 ID とラベルを一致させる。 |
| `structure.curriculumKind`, `curriculumLabel` | 分類資料の種別と表示名。既定表示は「出題基準」（`exam-standard`）。IPA の設定例は `syllabus` / 「シラバス」。 |
| `papers[].id`, `label`, `shortLabel`, `order` | 区分 ID（データの `block` と一致）、表示名、検索コード／問題出典用の短縮名、表示順。ID・順番は資格内でそれぞれ一意。区分の短縮名がない旧設定では ID を使う。 |
| `papers[].numbering`, `aliases`, `subject` | 問番号の振り直し `restart` または通し番号 `continuous`。検索別名の配列（既定は空）と、権利除外名に照合する科目名（省略または `null` 可）。ID・ラベル・短縮名も検索別名になる。 |
| `compactCode.prefix`, `example` | 資格別の検索接頭辞と例 `{code, session, block, number}`。接頭辞は例を含め公開資格間で正規化後に一意。省略時は接頭辞なし、例は従来の汎用午前コード。 |
| `compactCode.explainTemplate` | 検索例の説明。 `{code}` `{session}` `{block}` `{number}` を使用可。 `{session}` は整数回なら数値、文字列キーなら表示名。 `{block}` は区分の表示名。 |
| `compactCode.blockAliases` | `papers[].aliases` に追加・上書きする別名 → 区分 ID の写像。通常の別名は `papers` に書く。 |

検索コードは従来どおり全角英数字を半角化し、空白と「第」「回」「問」、ハイフン類、スラッシュを除去する。
別名と接頭辞の英字の大文字・小文字は区別しない。接頭辞は最長一致で、同長の場合は資格 ID 順
（同じ正規化済み接頭辞は検証でエラー）。本体は解釈可能な候補の中から、左から回のトークン、次に区分の
トークンをそれぞれ長い順に試す。同じトークンは回では設定の先頭、区分では `blockAliases` または
`papers[].order` の小さい方を優先する。回別名と同じ数値トークンでは別名が優先する。
区分が 0 または 1 と明示された試験では 1〜3 桁の数字を問番号として扱う。複数区分の通し番号では現行の
回番号優先の分割を踏襲する。振り直しの複数区分では区分トークンが必要。 `papers` を省略した v1 設定では
従来の午前・午後と英字冊子の一般的なトークンを受け付ける。

## 出典

| 項目 | 意味・省略時の扱い |
|---|---|
| `attribution.sourceTemplate` | フッター用。使える置換記号は `{authority}` と `{displayName}`。既定は `出典: {authority}ウェブサイト`。 |
| `attribution.questionSourceTemplate` | 個々の問題用。 `{authority}`（実施機関）、`{exam}`（試験名）、`{session}`（表示名）、`{sessionNumber}`（整数回または回キー）、`{block}`（表示名）、`{blockCode}`（短縮名）、`{number}`（問番号）、`{pages}`、`{sourcePdf}`、`{answerSourceLabel}` を使用可。 |
| `attribution.answerSourceLabel` | 正答資料の呼称。既定は「正答」。 |
| `attribution.licenseNote` | フッターの利用条件・加工表示。省略時は公開データ利用規約の URL がある場合に版番号から生成する。 |

問題出典の `{pages}` は `p.2`、`p.2–4` または空文字。 `{sourcePdf}` は `（ファイル名）` または
空文字。テンプレート側にこれらの括弧を重ねず、必要な空白をテンプレート自体に書く。省略時は回、試験名、
区分、ページ、資料名、正答資料の呼称を使い、実施機関が分かる場合は正答資料の出所にも入れる。

## 回の識別子と QID

| 項目 | 意味・省略時の扱い |
|---|---|
| `sessionEntries[].key`, `label` | 一意の回キー（`[a-z0-9-]+`）と表示名。整数回のキーは整数の文字列表現。 |
| `sessionEntries[].session`, `year`, `term` | 従来の整数回、実施年（西暦）、期。該当しない項目は省略または `null`。 |
| `sessionEntries[].status` | `published`（公開対象）、`planned`（予定）、`grading-pending`（採点未確定）、`non-public-cbt`（非公表 CBT）、`rights-excluded`（権利除外）、`missing`（原本欠落）、`example`（例）。 |
| `sessionEntries[].codeAliases` | 省略可。入力を正規化した後に照合する回の別名。例は `2025春`、`令和7年度春期`。 |

既存 QID `{qual}-{session:int}-{block}-{num3}` と対応 URL は恒久的に維持する。新規の非整数回は
`sessionEntries[].key`（例 `2025-spring`）を将来の QID と URL の回部分に使う。現段階の lib はキーでの
表示名解決、検索コードの解析、明示設定での出典生成に対応する。`parseQid` とルート生成は既存の整数形式。
`sessionEntries` を記入する場合、公開整数回は `sessions` と一致させ、収集対象の整数回にも公開・予定・保留
などの該当状態を付けて `plannedSessions` と揃える。Worker の D1 `sessions.session` と publish CLI の
`--session` は整数のため、キーを使った本投入時に D1、CLI、QID／URL の解析、検索索引、Reader の回別導線と
保存履歴、コーパスをまとめて対応する必要がある。

## ライセンスとゲート

| 項目 | 意味・省略時の扱い |
|---|---|
| `license.terms_url`, `terms_title`, `terms_coverage`, `verified_at`, `pdl_url` | 実施機関の一次資料 URL・確認済みのページ題名・適用範囲・確認日と、適用が確認できた場合の PDL URL。 |
| `license.reproduction`, `commercial_use`, `redistribution`, `modification` | 複製（`true` / `false` / `conditional`）、商用利用、再配布、改変の条件。 |
| `license.attribution_required`, `notification_required`, `permission_required`, `third_party_content` | 出典表示、通知、許諾の要否と第三者コンテンツの扱いに関する確認記録。 |
| `license.excludedSubjects` | 公開対象から除外する区分 ID または `papers[].subject`。省略時は空。両方の権利記録の除外集合を適用する。 |
| `license.notification` | `{required, recordedAt, note}`。要否、実施済み通知の日付または日時、記録の参照先。両方記入する場合、`required` を同じ設定内の `notification_required` と一致させる。 |
| `license.purposeCondition` | 試験制度等に関する利用目的の条件。該当時はログ警告として出る。 |
| `license.materials` | 素材別の明示条件。現行配布は `questionText` と `answers` の複製・商用利用・改変・出典表示条件を参照する。省略可または `null`。 |

`licenseRegistryId` で引いた台帳の状態が `verified_permitted` / `verified_conditional` の場合のみ先へ進む。
設定と台帳のいずれかで問題文の複製不可（全体または `materials.questionText`）、配布に必須の正答の複製不可、
改変不明、商用利用不明・禁止、必須通知の未記録、またはライセンス値に `unknown` が含まれる場合は保留する。
条件付き複製では除外科目または明示的な問題文の複製許可を記録する。商用利用が条件付き、利用目的条件あり、
出典表示必須で両方のテンプレートが空の場合は警告する。ログの警告とあわせて利用条件を確認する。

除外区分の問題は site-data 生成時に除き、manifest の `excludedReasons` に問題 ID ごとの理由を残す。
publish でも問題バンドルと索引を検査する。回だけを更新するときは残す回の索引も検査する。
図表の第三者権利と公式正答・Golden の確認は引き続き既存ゲートで扱う。

## IPA の記入例をたどる

1. `_example-ipa-ap.json` は `ipa_ap` の台帳記録を参照する。出典は年度・期・試験区分・時間区分・問番号を含めて「出典：令和7年度 春期 応用情報技術者試験 午前 問1」と表示する。
2. `AP2025春午前1` を明示設定で検索すると、`2025-spring`、`AM`、問 1 に解決する。`sessionUnit` は「この期」「N期分」に合わせて「期」、`bookletLabel` は「時間区分」。
3. 設定を追加したら `node reader/scripts/gen-qual-config.mjs` を実行し、`node reader/scripts/validate-qualifications.mjs --self-test` で設定・生成物・表示・検索・ゲートを検証する（Node 22.18 以降と Python 3）。整数回で対応済みの試験の投入手順は [資格・回の投入手順](../QUALIFICATION_INJECTION.md) を参照。

IPA の午後は記述式・問題選択制で、Reader では記述の `inputKind` は `none`。記述式、部分点、公式正答
のない回、既存形式に合わないコーパスのパーサーは未対応。現行の publish 許可フィールド、整数回の格納、
資格 ID と URL スラッグの一致は維持している。医師 PoC の分類・チャレンジ生成は引き続き個別処理。
