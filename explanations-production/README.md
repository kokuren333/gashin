# 解説量産（explanations-production）

Ren指示（2026-12-10 21:21 JST）: コーパス完成を受け、ai-server側で
Codex Luna（調査）× Claude Sonnet（執筆）× Codex Sol（査読）、
メモリ・CPUの8〜9割まで使って並列に解説生産を回す。

## 方式（B方式・本番標準）

分野分類（Luna）→ 中項目分類（Luna＋Solブラインド、Sonnet裁定）
→ 概念クラスタ（Luna）→ 知識調査（Luna）→ 事前監査（Sol、図添付）
→ 知識補修（Luna）→ コア執筆（Sonnet）→ 自由パート執筆（Sonnet）
→ 圧縮（必要時 Sonnet）→ 全量査読（Sol）→ 差分修正/差分査読（最大2回）
→ 対象クリアランス（Luna調査→Sonnet修正→Sol査読、最大2回）
→ 決定論的検証 → 公開可能JSON。ゲート: 未解消S1=0 かつ 未解消S2a=0。
上限超過・失敗は quarantine へ隔離し公開しない。
読者向け本文（summary / keyPoints / optionExplanations / eraNote / aiAdvice /
yomimono / tables）に「知識ファイル」等の制作工程言及を出さない（Ren実機指摘
2026-12-10 23:03）。執筆指示＋査読チェックリスト（S2b級
`internal_process_leak`、公開前に必ず除去）＋決定論的バリデータで三重に防ぐ。
根拠の限界は工程ではなく医学的根拠の限界として書くか、knowledgeGaps
（内部用）にだけ記録する。

## 実行

- ハーネス: `harness/prepare_input.py`（入力生成）、`harness/orchestrator.py`（ai-server実行）
- ai-server: `~/gashin-explain-prod/`（input / work / output）、systemd user unit `gashin-explain-prod`
- 同時実行上限: 全体192 / Codex計64（Luna計48・Sol48）/ Sonnet80（Codex同時160でWebSocket接続失敗が多発したため実測で調整）。Luna内訳は調査20・知識補修28・概念8で、補修完了が執筆投入の律速のため補修へ寄せ、Sol監査・査読用にCodex枠も確保する。Sonnet実働は知識補修完了で解放される問題数で決まり、枠80はバースト吸収用。Claude枠はデザインOpusと共有のため、429時はクールダウンで自動後退する。
  systemd側で CPUQuota=2600%（32スレッドの約81%）、MemoryMax=105G。
  資源ガード: load1>=29 または空きメモリ<14GiB で新規投入を止める。
  429系はプロバイダ単位クールダウン＋再試行（最大3回）。
- 再開可能: 各ステージ出力JSONが正本。妥当な出力は再実行時にスキップ。
- 図: ai-server既存 `~/gashin-reader/corpus/assets/medical` を参照（転送なし）。
  公式非公表図（医師28問）は所見を推測せず明記する。

## 順序

1. 医師 4,100問（既存70問を除く4,030問を新規生産、23分野並行）
2. 以降は薬剤師 → 歯科医師 → 看護師 → 保健師 → 助産師 → 理学療法士
   → 作業療法士 → 臨床検査技師 → 診療放射線技師 → 管理栄養士（採点保留回は除外）
   の順を基本とし、各資格で出題基準・分類・概念を資格ごとに分ける。
   歯科衛生士は問題文の公式出典が無いため対象外（保留継続）。

## 出力

- 公開可能解説: `explanations/medical/<回>/<問題ID>.json`（既存70問と同形式）
- 分類: `explanations-production/medical/classification.json`
- 概念・知識・分野レポート: `explanations-production/medical/{concepts,knowledge,field-reports}/`
- 隔離: `explanations-production/quarantine/`（理由付き、公開禁止）
