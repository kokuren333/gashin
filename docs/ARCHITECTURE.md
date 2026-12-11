# GASHIN アーキテクチャ

## 3層構造

| 層 | 役割 | 置き場所 |
|---|---|---|
| **GASHIN Corpus** | 公式問題・正答・図表・原本・権利情報の構造化データベース | `corpus/` |
| **GASHIN Harness** | 根拠探索・Claim 抽出・解説生成・独立査読・品質保証 | `harness/` |
| **GASHIN Reader** | 高速・完全レスポンシブ・オフライン対応の学習アプリ（静的＋PWA） | `reader/` |

初期は1リポジトリ・1プロダクト。マイクロサービス化しない。原則: Content-first / Local-first / Evidence-first / Static-first / Fidelity-first。

## Corpus パイプライン（Sonomama 由来）

```
00 Acquire       公式PDF・別冊・正答表・採点取扱い資料を取得し、マニフェスト（URL/取得日時/SHA-256/サイズ/ページ数）付きで保管
01 Render        PDF をページ画像へ決定論的にレンダリング（約300dpi PNG）
02 Read          Vision 読み取り。ページ単位で「ブロック転記」を出す（完成JSONを作らせない）
03 Assemble      ページ跨ぎ・連問・共通症例文の統合（原則コードで行う。LLM再統合は曖昧な場合のみ）
04 Canonicalize  意味を変えない構造正規化のみ（書き直し禁止。原文データと正規化データを別保持）
05 Anchor        原本ハッシュ・ページ・座標・問題ID を呼び出し側が決定的に付与
06 Reconcile     公式正答表（期待される問題ID集合）・採点除外・複数正解との集合突合
07 Verify        3層検証（下記）
08 Release Gate  権利・欠損・品質を確認し公開可能データを確定（RELEASE_GATE.md）
```

### Read 段の主エンジン: Hydrogen（agy 経由）
- Sonomama の読み取り段の実績に基づき、本番 Read の主担当は **Antigravity（agy）経由の Hydrogen** とする。既定 **Hydrogen Low**、判読不能ページのみ **Hydrogen Medium** で再試行。
- 並列度は Low 同時2 / Medium 同時1（律速は Google 側の枠）。実測スループット: 同時2で約12秒/頁÷2（300頁≒30分）。
- 検証段（Reader B）は Hydrogen と別系統のモデルによる**ブラインド独立再転記**とし、決定論的差分比較で検証する。

### 検証3層
- **Layer 1 機械検証（全件）**: 問題ID集合の一致、選択肢数・ラベル、正答の存在、参照ID、JSON Schema、重複・欠損。
- **Layer 2 独立 Vision 検証**: Reader B が原本画像から独立に再転記（A の出力・正答は見せない）。数値・単位・否定語・左右は厳格差分、改行・空白は自動正規化して比較。
- **Layer 3 例外解決**: 不一致のみ上位モデルでの局所再読み取り、または隔離キューへ。

### 別冊（図表）の扱い
- 本文と別冊は**独立に解析**し、複合キー（試験ID＋回次＋区分＋別冊参照番号）で決定的 JOIN する。参照番号だけをグローバル ID にしない。
- LLM は図の位置指定のみ。切り抜きはコードが行う。校正波形・誘導名・目盛・スケールバーを切らないよう余白を持たせる。
- 画像の AI 高精細化・色調補正・欠損補完は行わない。非公表図は欠落として扱い復元しない。
- 紐付け状態: `resolved / missing / ambiguous / officially_withheld / rights_pending / crop_failed`。

### 正答データ
- 正答表は**最初に解析**し「期待される問題ID集合」として使う。
- 正答データは「正答値表」＋「合格発表側の採点取扱い別紙（採点除外・複数正解・正解者のみ採点等）」の二段マージが必須。正答値表だけでは公開しない。

## ディレクトリ構成

```
gashin/
  AGENTS.md / ARCHITECTURE.md / CONTENT_POLICY.md / LICENSE_POLICY.md
  EVIDENCE_POLICY.md / RELEASE_GATE.md / LEDGER.md
  packages/schema/     問題スキーマ（4軸＋ID＋状態enum）
  corpus/
    raw/<exam>/<session>/    原本PDF＋manifest.json
    answers/<exam>-<session>.json   期待される問題ID集合＋正答
    render/<exam>/<session>/<block>/  ページ画像 PNG
    parsed/<exam>/<session>/  読み取り・構造化JSON
  harness/             根拠探索・解説生成・査読
  reader/              公開サイト（PWA）
  quarantine/          隔離キュー（失敗理由・原本ページ・候補を保存）
```

## 技術メモ
- 問題ID: `medical-120-A-001` 形式（exam-session-block-number）。安定IDとし、リビジョンは ID を変えずに管理する。
- 版管理は分離する: Source document / Question revision / Answer revision / Explanation revision / License revision / Release version。
- PyMuPDF は AGPL/商用ライセンスの扱いを確認してから採用する（現行ツールは poppler 系＋pypdf）。
- 検索・一覧は生成時に静的化すれば初期は D1 不要。問題ページは JS なしで読める HTML として配信する。
