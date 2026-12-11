# LICENSE_POLICY — 利用条件・権利ポリシー

## 基本原則
- 収録の可否は試験ごとの利用条件で判定する。**条件が未確認（unknown）の試験・素材は自動公開を禁止する。**
- 「公式サイトに掲載されている」ことと「商用サイトに再掲載できる」ことは同義ではない。
- 利用条件は試験ごとに設定として保持し、条件スナップショット（取得日・URL・ハッシュ）を保存する。

## 厚労省系（第1フェーズ）の前提
- 厚生労働省サイトのコンテンツは公共データ利用規約（PDL）1.0 の枠組み: 出典明記・加工明記を条件に利用可。ただし**第三者が権利を有する部分は除外**される。
- 各回の問題公開ページに試験固有の転載条件は確認されていない（2026-12-09 実測調査）。
- **省サイト全体規約の再読: 実施済み（2026-12-10）**。厚生労働省「利用規約・リンク・著作権等」（https://www.mhlw.go.jp/chosakuken/index.html ）は、同省コンテンツを特記・権利表記がない限り PDL 1.0 で利用可と明示。別紙（同 /exhibit.html）の適用外はシンボルマーク類・労働委員会関係命令・裁判例データベース・公示送達等のみで、国家試験問題は含まれない。PDL 1.0 原文はデジタル庁（https://www.digital.go.jp/resources/open_data/public_data_license_v1.0 ）で確認: 複製・公衆送信・翻案・商用利用可、出典明記と加工明記が条件、第三者権利は利用者責任で対象外。config/qualifications/{medical,dentist}.json の terms_url / verified_at / terms_coverage に記録済み。

## 試験ごとのライセンス設定（スキーマ）
```json
{
  "exam_id": "medical",
  "license": {
    "commercial_use": "allowed | prohibited | unknown",
    "redistribution": "allowed | prohibited | unknown",
    "modification": "allowed | prohibited | unknown",
    "attribution_required": true,
    "notification_required": false,
    "permission_required": false,
    "third_party_content": "review_required",
    "terms_url": "...",
    "verified_at": "YYYY-MM-DD"
  },
  "coverage": {
    "max_years": 10,
    "official_answers_required": true,
    "essay_enabled": false,
    "practical_enabled": false
  }
}
```
団体ごとに条件が異なる実例（ChatGPT 総覧より、収録前に一次確認が必要）: IPA＝出典明記・改変明記・教育目的／電気技術者試験センター＝利用通知が必要／社会福祉振興・試験センター＝問題文の改変禁止。

## 図表・画像の権利
- PDL 1.0 でも第三者権利（患者写真、論文図版、教科書図版等）は別扱い。権利帰属が個別に確認できない画像は**公開保留（rights_pending）**を原則とする。
- 別冊の公式注記「一部非公表又は加工により実際の画像と異なる」は完全性に関する注意であり、非公表の理由が第三者権利である可能性が高い。非公表図は復元しない。
- 心電図・X線・CT・MRI・病理標本・患者写真は、権利と個人識別情報の両面で慎重に扱う。

## リンクの扱い
- 通常リンク／ホットリンク（他サイト画像の画面内読み込み）／複製・再配信は別の行為として区別する。
- 他サイトの画像は原則ホットリンクしない。他サイトの図表は再利用許諾がなければ掲載しない。
- 直接リンクが制限されている資料は、掲載ページへのリンク＋資料名・版・章節・ページ番号の表示で辿れるようにする。制限を迂回するプロキシ・ミラーは実装しない。
- 自前ホスティングするもの: 権利確認済みの公式問題文・公式正答・過去問図表、独自解説、独自作成の表・SVG。ガイドライン全文・論文全文はホスティングしない。

## 事故時のフロー
実施団体等から指摘を受けた場合: 記録 → 対象アイテムの一時非表示 → 権利の再確認 → 問題文・画像を外し公式リンク＋独自解説のみに切替 → 再確認後にのみ再公開。
