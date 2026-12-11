// Shared question sets module (detachable). Spec: Neon 2026-12-11.
// Invariants: grading split server-side, verbatim Local-lock, tenant_id/visibility from day one.
export const LIMITS = { zipBytes: 5*1024*1024, expandedBytes: 20*1024*1024, files: 100, ratio: 100, questions: 200, ratePerDay: 5 };
export type Visibility = 'local'|'unlisted'|'public'|'tenant';
export interface Manifest { schemaVersion:string; title:string; description:string; language?:string;
  sourceType:'original'|'adapted'|'verbatim'; license:string; rightsDeclaration:string;
  examCategory?:string; difficulty?:string; tags?:string[]; curriculumRefs?:string[];
  authorDisplayName?:string; provenance?:{generatorModel?:string;kitVersion?:string};
  sources?:{id:string;title:string;url?:string}[] }
export interface Block { type:string; text?:string; rows?:string[][] }
export interface SharedQuestion { id:string; content:Block[]; options:{label:string;blocks:Block[]}[];
  response?:{type:string;selectCount?:number}; grading?:{type:string;answerLabels:string[]}; sourceRefs?:string[] }
export interface SharedExplanation { questionId:string; summary:string; keyPoints?:string[];
  optionAnalyses:{label:string;verdict?:string;explanation:string}[]; uncertainFlags?:string[];
  aiAdvice?:string; yomimono?:string|{title?:string;body:string} }
export interface Bundle { manifest:Manifest; questions:SharedQuestion[]; explanations:SharedExplanation[] }
export interface VErr { path:string; expected:string; actual:string }

const DANGER = /<script|javascript:|\bon\w+\s*=/i;
function scanText(v:unknown,path:string,errs:VErr[]){
  if(typeof v==='string'){ if(DANGER.test(v)) errs.push({path,expected:'no script/javascript:/on*= ',actual:v.slice(0,60)});
    if(/^https?:\/\//.test(v)&&!v.startsWith('https://')) errs.push({path,expected:'https:// URL only',actual:v.slice(0,60)}); }
  else if(Array.isArray(v)) v.forEach((x,i)=>scanText(x,`${path}[${i}]`,errs));
  else if(v&&typeof v==='object') Object.entries(v).forEach(([k,x])=>scanText(x,`${path}.${k}`,errs));
}
export function validateBundle(b:any, visibility:Visibility): VErr[] {
  const e:VErr[]=[]; const req=(c:boolean,p:string,ex:string,ac:any)=>{if(!c)e.push({path:p,expected:ex,actual:String(ac).slice(0,80)})};
  if(!b||typeof b!=='object') return [{path:'$',expected:'bundle object',actual:typeof b}];
  const m=b.manifest??{};
  req(m.schemaVersion==='1.0','manifest.schemaVersion','"1.0"',m.schemaVersion);
  req(!!m.title,'manifest.title','non-empty string',m.title);
  req(!!m.description,'manifest.description','non-empty string',m.description);
  req(['original','adapted','verbatim'].includes(m.sourceType),'manifest.sourceType','original|adapted|verbatim',m.sourceType);
  req(!!m.license,'manifest.license','non-empty string',m.license);
  req(!!m.rightsDeclaration,'manifest.rightsDeclaration','non-empty string',m.rightsDeclaration);
  if(m.sourceType==='verbatim'&&(visibility==='unlisted'||visibility==='public'))
    req(['PDL-1.0','CC0'].includes(m.license),'manifest.license','verbatim server save requires PDL-1.0 or CC0 (else Local only)',m.license);
  const qs=b.questions, ex=b.explanations;
  req(Array.isArray(qs)&&qs.length>=1&&qs.length<=LIMITS.questions,'questions',`1..${LIMITS.questions} items`,Array.isArray(qs)?qs.length:typeof qs);
  req(Array.isArray(ex),'explanations','array',typeof ex);
  if(Array.isArray(qs)){
    const ids=new Set<string>();
    qs.forEach((q:any,i:number)=>{
      req(!!q?.id,`questions[${i}].id`,'non-empty',q?.id); if(q?.id){req(!ids.has(q.id),`questions[${i}].id`,'unique',q.id);ids.add(q.id);}
      req(Array.isArray(q?.content)&&q.content.length>0,`questions[${i}].content`,'non-empty blocks',q?.content?.length);
      const opts=q?.options; req(Array.isArray(opts)&&opts.length>=2&&opts.length<=10,`questions[${i}].options`,'2..10 options',opts?.length);
      const labels=new Set((opts??[]).map((o:any)=>o.label));
      const ans=q?.grading?.answerLabels;
      req(Array.isArray(ans)&&ans.length>=1,`questions[${i}].grading.answerLabels`,'non-empty array',ans);
      (ans??[]).forEach((a:string)=>req(labels.has(a),`questions[${i}].grading.answerLabels`,'label within options',a));
    });
    if(Array.isArray(ex)){
      const byId=new Map(ex.map((x:any)=>[x?.questionId,x]));
      qs.forEach((q:any,i:number)=>{
        const x=byId.get(q.id);
        req(!!x,`explanations[questionId=${q.id}]`,'explanation present',x?'ok':'missing');
        if(x){ req(!!x.summary,`explanations.${q.id}.summary`,'non-empty',x.summary);
          if(x.aiAdvice!==undefined) req(typeof x.aiAdvice==='string'&&!!x.aiAdvice.trim()&&x.aiAdvice.length<=600,`explanations.${q.id}.aiAdvice`,'optional non-empty string <=600 chars',typeof x.aiAdvice==='string'?x.aiAdvice.length:typeof x.aiAdvice);
          if(x.yomimono!==undefined){ const y=x.yomimono;
            if(typeof y==='string') req(!!y.trim()&&y.length<=1000,`explanations.${q.id}.yomimono`,'optional non-empty string <=1000 chars',y.length);
            else { req(!!y&&typeof y==='object'&&typeof y.body==='string'&&!!y.body.trim()&&y.body.length<=1000,`explanations.${q.id}.yomimono.body`,'non-empty string <=1000 chars',typeof y?.body==='string'?y.body.length:typeof y?.body);
              if(y?.title!==undefined) req(typeof y.title==='string'&&y.title.length<=80,`explanations.${q.id}.yomimono.title`,'optional string <=80 chars',typeof y.title==='string'?y.title.length:typeof y.title); } }
          const covered=new Set((x.optionAnalyses??[]).map((o:any)=>o.label));
          (q.options??[]).forEach((o:any)=>req(covered.has(o.label),`explanations.${q.id}.optionAnalyses`,'covers all options',`missing ${o.label}`)); }
      });
    }
  }
  scanText(b,'$',e);
  return e;
}
export function retryPrompt(errs:VErr[]):string{
  return ['前回の成果物は検証で不合格でした。以下のエラーをすべて修正してください。',
    '**修正済みの `gashin-set-<slug>.zip`（manifest.json / questions.json / explanations.json、図がある場合のみ assets/）を作成し、ダウンロードできるzipファイルとして返してください。** JSONを本文に貼るだけでは不可です。',
    'zipファイルを作成・添付できない環境の場合のみ、単一JSON（bundle: {"manifest":{...},"questions":[...],"explanations":[...]}）をコードブロックで出力してください。',
    ...errs.map(x=>`- ${x.path}: 期待=${x.expected} / 実測=${x.actual}`)].join('\n');
}
export interface KitInput { theme:string; count:number; format:string; extra:string; urls:string; faithful:boolean; category:string }
export function buildPrompt(k:KitInput, mode:'kit'|'copy'='kit'):string{
  const two=/二|2つ/.test(k.format||'');
  const workKit=`## 作業方式（最重要）
このキットzipには、編集対象のファイルがすべて入っています。**ファイルを直接編集・置換して、同じ構成のzipで返してください。**

キットの中身:
- \`PROMPT.md\` … この指示書（編集しない）
- \`SCHEMA.json\` … 出力形式のJSON Schema（編集しない）
- \`kit-manifest.json\` … 作成条件（編集しない）
- \`manifest.json\` … ★編集対象: セットのメタデータ（テンプレート入り）
- \`questions.json\` … ★編集対象: 問題（${k.count}問分の骨格と例文入り。例文はすべて置換すること）
- \`explanations.json\` … ★編集対象: 解説（骨格入り）
- \`sources/\` … 参考資料（添付された場合）

手順:
1. \`sources/\` の資料と下記の参考資料URLを確認する。
2. \`manifest.json\` / \`questions.json\` / \`explanations.json\` の「（要編集）」をすべて実内容に置換する。骨格の構造（フィールド名・id形式）は変えない。
3. 下記の自己検証ルーブリックで全問を点検し、JSONとして妥当か確認する（可能ならパースして検証）。
4. \`manifest.json\` / \`questions.json\` / \`explanations.json\`（＋図を使う場合のみ \`assets/*.png|jpg|webp\`）を **\`gashin-set-（テーマの英字スラッグ）.zip\`** として返す。PROMPT.md等のキット用ファイルは成果物zipに入れない。

ファイル編集ができないチャットUIの場合のみ、最後に単一JSON（bundle: {"manifest":{...},"questions":[...],"explanations":[...]}）をコードブロックで出力してください。その場合も内容・品質基準は同じです。`;
  const skeleton=JSON.stringify({manifest:templateManifest(k),questions:templateQuestions(k).slice(0,1),explanations:templateExplanations(k).slice(0,1)},null,2);
  const workCopy=`## 作業方式（最重要）— このプロンプトだけでzipを返す
添付ファイルやキットzipは渡しません。**このプロンプト内の仕様・スキーマ・雛形だけから、下記の3ファイルを新規作成し、zipに固めて、ダウンロードできるzipファイルとして返してください。**
JSONをチャット本文に貼るだけ、コードブロックで出すだけ、は不可です（zip作成が本当に不可能な場合の例外は末尾）。

成果物zipの構成（ルート直下に置く。フォルダで包まない）:
\`\`\`
gashin-set-<テーマの英字スラッグ>.zip
├─ manifest.json        （必須: セットのメタデータ）
├─ questions.json       （必須: 問題 ${k.count}問の配列）
├─ explanations.json    （必須: 解説 ${k.count}件の配列。questionsと1対1）
└─ assets/              （図を使う場合のみ: *.png / *.jpg / *.webp。SVG禁止）
\`\`\`

手順:
1. 下記の作成条件と参考資料URLを確認する（URLが開けない場合は無理に使わず、出典を捏造しない）。
2. 後掲の雛形JSONの構造（フィールド名・id形式 q-001〜）をそのまま使い、「（要編集）」をすべて実内容に置換して manifest.json / questions.json / explanations.json を作成する。雛形の例文は残さない。
3. 自己検証ルーブリックで全問を点検し、各JSONがパースできること、questions と explanations が1対1であることを確認する（実行環境があれば実際にパース・検証する）。
4. 3ファイル（＋図がある場合のみ assets/）を **\`gashin-set-<slug>.zip\`** に固め、**ダウンロード可能なzipファイル（添付・成果物・ダウンロードリンク）として返す**。返答文には、ファイル名・問題数・テーマだけを短く書く。

### スキーマ（このプロンプトに埋め込み済み。外部ファイルは不要）
\`\`\`json
${SCHEMA_JSON}
\`\`\`

### 雛形（構造の正本。manifest は全項目、questions / explanations は1件分の例。実際は ${k.count} 件ずつ作る）
\`\`\`json
${skeleton}
\`\`\`

フィールドの要点:
- manifest.schemaVersion は "1.0" 固定。sourceType は original / adapted / verbatim のいずれか。license と rightsDeclaration は必須。
- questions[].id は q-001, q-002, … の連番。content は {type:"paragraph",text:"..."} の配列。options は {label:"a"〜"e",blocks:[{type:"paragraph",text:"..."}]} の配列（2〜10個）。grading.answerLabels に正答ラベルを入れる。sourceRefs は manifest.sources の id 参照（任意）。
- explanations[].questionId は対応する questions[].id と一致させる。summary 必須、optionAnalyses は全選択肢分（label ごとに explanation）必須。aiAdvice（文字列）と yomimono（{title,body}）も原則すべての解説に付ける（任意項目だが生成対象）。

### 例外（フォールバック）
zipファイルの作成・添付ができないチャットUIの場合**のみ**、単一JSON（bundle: {"manifest":{...},"questions":[...],"explanations":[...]}）を1つのコードブロックで出力してください。その場合も内容・品質基準・件数は同じです。`;
  return `# 共有問題セット作成${mode==='copy'?'プロンプト':'キット'}（臥薪嘗胆 shared-sets kit v1.3）

あなたは国家試験・専門試験の問題作成者です。**実在の問題集・過去問と同じ水準**の問題セットを作ってください。
「それっぽいクイズ」ではなく、受験者が本番形式で演習でき、解説で学び直せる問題集が目標です。

${mode==='copy'?workCopy:workKit}

## 作成条件
- テーマ: ${k.theme||'（自由）'}
- 問題数: ${k.count}問（厳密にこの数）
- 形式: ${k.format}（選択肢は原則5つ a〜e、正答は${two?'2つ':'1つ'}）
- 資格カテゴリ: ${k.category||'general'}
- 参考資料URL: ${k.urls||'なし'}
- 追加指示: ${k.extra||'なし'}
- 忠実モード: ${k.faithful?'ON — 添付資料・既存問題集の文面を一言一句変えずに問題化すること（sourceTypeは"verbatim"。解説は自分の言葉で書く）':'OFF — 自分の言葉で作問すること（sourceTypeは"original"または"adapted"）'}

## 問題の質の基準（問題集らしくするための必須条件）
1. **症例・場面設定を基本とする**: 臨床・実務系テーマでは、年齢・性別・主訴・経過・身体所見・検査値を含む短い症例文（3〜6文）から始める。「〜について正しいのはどれか」だけの単純想起問題は全体の2割以下。
2. **単一最良解（single best answer）**: 正答は1つ（形式が択二なら2つ）に明確に決まること。「より適切」な程度の差でしか決まらない曖昧な問題を作らない。複数の選択肢が同時に正しくならないか全問点検する。
3. **誤答選択肢はもっともらしく**: 誤答は「よくある誤解」「似た疾患・似た概念」「一歩手前／一歩先の対応」から作る。明らかに場違い・長さが極端に違う・用語のカテゴリが違う選択肢は禁止。全選択肢を同じ粒度・同じ文体・同程度の長さにそろえる。
4. **判別点が1問に1つ**: 各問で問う判断（診断／次の一手／禁忌／計算／制度の適用等）を1つに絞る。症例の所見は判別に必要なもの＋現実的なノイズ程度にし、無関係な情報を詰め込まない。
5. **難易度較正**: 基礎（典型例・定石）:標準（鑑別・応用）:難（例外・合併・落とし穴）＝およそ 3:5:2。難問は知識の細部ではなく判断の分岐で難しくする。
6. **数値・基準は正確に**: 検査基準値、用量、期間、割合などの数値は出典で確認できるものだけ使う。確認できない数値は書かないか [?] と明記する。
7. **否定形・例外形は控えめに**: 「誤っているのはどれか」は全体の2割以下。二重否定は使わない。
8. **重複回避**: 同じ知識点を言い換えただけの問題を並べない。テーマ内の主要論点をまんべんなくカバーする。

## 解説の基準
- summary: 結論を1文で（正答とその核心）。
- keyPoints: 判別点・鑑別・次の一手を最大3点。
- optionAnalyses: **全選択肢**について、この症例・条件ではなぜ正しい／誤りかを所見と結び付けて2〜3文で書く。「誤りである」だけの説明は不可。誤答が「どんな場合なら正しくなるか」に触れるとなおよい。
- aiAdvice: 表示名「AI ADVICE」。受験者・先輩視点の1〜3文の助言（覚え方、似た問題での判別のコツ、落とし穴の回避）。温かく具体的に。summary や optionAnalyses の言い換えで済ませない。
- yomimono: {title, body} 形式の読み物コラム。title は短い見出し（80字以内）、body は問題を入口にした200〜400字の読み物（背景・歴史・実務での意味・関連知識への橋渡し）。事実主張は出典で裏づけ可能な範囲に限定し、確認できない逸話・数値を創作しない。解説本文の繰り返しにしない。
- 出典: manifest.sources に実在する出典（ガイドライン・公式資料・教科書）を挙げ、各問の sourceRefs で対応付ける。**出典・URLを捏造しない**。URLが確実でない場合は url を省略し title のみにする。

## 良い例・悪い例
悪い例（単純想起＋場違いな誤答）:
「心不全の治療薬はどれか。a. 利尿薬 b. 抗菌薬 c. 抗がん薬 d. 睡眠薬 e. 湿布」
→ 症例なし、誤答がカテゴリ違いで消去法が効きすぎ、学びがない。

良い例（症例＋判別＋もっともらしい誤答）:
「68歳の男性。3日前からの労作時呼吸困難と起座呼吸を主訴に来院した。血圧158/96mmHg、脈拍104/分、SpO2 91%（室内気）。両肺底部に湿性ラ音、下腿に圧痕性浮腫を認める。胸部X線で心拡大と肺うっ血を認める。まず行うべき対応として最も適切なのはどれか。
a. 酸素投与とフロセミド静注 b. β遮断薬の増量 c. 大量輸液 d. 気管支拡張薬の吸入のみで経過観察 e. 抗菌薬の投与」
→ 所見から急性心不全と判断させ、次の一手を問う。誤答はそれぞれ「慢性期なら正しい」「肺炎なら正しい」など文脈次第で成立するもの。

## 厳守ルール
- 出典を捏造しない。不明な点は [?] と明記し uncertainFlags に入れる。
- 正答は grading.answerLabels に選択肢ラベルで入れる。
- 生HTML・script・javascript: URLは禁止。URLは https:// のみ。
- 「（要編集）」の残存は不合格。例文の症例をそのまま残さない。

## 自己検証ルーブリック（返す前に全問チェック）
- [ ] 問題数が ${k.count} 問で、questions と explanations が1対1対応している
- [ ] 各問: 正答が${two?'2つ':'1つ'}に明確に決まり、他の選択肢が同時に正しくならない
- [ ] 各問: 誤答がもっともらしく、全選択肢の粒度・長さがそろっている
- [ ] 症例・場面設定が中心で、単純想起は2割以下。否定形は2割以下
- [ ] 難易度配分がおよそ 基礎3:標準5:難2 になっている
- [ ] 全選択肢の optionAnalyses が症例所見と結び付いた理由になっている
- [ ] 全解説に aiAdvice（1〜3文）と yomimono（{title,body}、body 200〜400字）があり、事実主張が出典の範囲内
- [ ] 数値・基準・出典が確認可能な範囲で、捏造URLがない
- [ ] 「（要編集）」が残っていない。JSONがパースできる
`;
}

// --- kit templates: prefilled skeletons the agent edits/replaces in place ---
export function templateManifest(k:KitInput){
  return {schemaVersion:'1.0',
    title:`（要編集）${k.theme||'テーマ'} 演習${k.count}問`,
    description:'（要編集）対象者・範囲・難易度を1〜2文で。例: 初期研修医向け。代表的疾患の診断と初期対応を確認する。',
    language:'ja', sourceType:k.faithful?'verbatim':'original', license:'CC-BY-4.0',
    rightsDeclaration:'自作または権利処理済みの問題であることを確認しました',
    examCategory:k.category||'general', difficulty:'standard',
    tags:['（要編集）タグ1','（要編集）タグ2'], curriculumRefs:[], authorDisplayName:'anonymous',
    provenance:{generatorModel:'（あなたのモデル名を記入）',kitVersion:'1.3'},
    sources:[{id:'src-1',title:'（要編集）出典名（ガイドライン・教科書等）',url:'https://example.org/'}]};
}
export function templateQuestions(k:KitInput){
  const n=Math.max(1,Math.min(k.count||10,200));
  const two=/二|2つ/.test(k.format||'');
  return Array.from({length:n},(_,i)=>({
    id:`q-${String(i+1).padStart(3,'0')}`,
    content:[{type:'paragraph',text:i===0?'（要編集・例文を置換）68歳の男性。3日前からの労作時呼吸困難と起座呼吸を主訴に来院した。血圧 158/96 mmHg、脈拍 104/分、SpO2 91%（室内気）。両肺底部に湿性ラ音を聴取し、下腿に圧痕性浮腫を認める。胸部X線で心拡大と肺うっ血を認める。まず行うべき対応として最も適切なのはどれか。':'（要編集）症例・場面設定（3〜6文）＋問い。判別点は1つに絞る。'}],
    options:['a','b','c','d','e'].map(label=>({label,blocks:[{type:'paragraph',text:`（要編集）選択肢${label} — 正答と同程度に具体的で、もっともらしい内容にする`}]})),
    response:{type:'choice',selectCount:two?2:1},
    grading:{type:'exact_set',answerLabels:two?['a','b']:['a']},
    sourceRefs:['src-1']}));
}
export function templateExplanations(k:KitInput){
  const n=Math.max(1,Math.min(k.count||10,200));
  return Array.from({length:n},(_,i)=>({
    questionId:`q-${String(i+1).padStart(3,'0')}`,
    summary:i===0?'（要編集）結論を1文で。例: 急性心不全のうっ血に対しては、まず酸素投与と利尿薬・血管拡張薬による前負荷軽減を行う。':'（要編集）結論を1文で。',
    keyPoints:['（要編集）判別点1: 症例のどの所見が診断を決めるか','（要編集）判別点2: 似た疾患との鑑別','（要編集）判別点3: 次の一手・禁忌'],
    optionAnalyses:['a','b','c','d','e'].map(label=>({label,verdict:label==='a'?'correct':'incorrect',
      explanation:'（要編集）この選択肢が正しい／誤りである理由を、症例所見と結び付けて2〜3文で。単に「誤り」と書かない。'})),
    aiAdvice:'（要編集）AI ADVICE: 受験者・先輩視点の1〜3文。覚え方・判別のコツ・落とし穴の回避を具体的に。',
    yomimono:{title:'（要編集）読み物の見出し',body:'（要編集）問題を入口にした200〜400字の読み物コラム。背景・実務での意味・関連知識への橋渡しを、出典で裏づけ可能な事実の範囲で書く。解説の繰り返しにしない。'},
    uncertainFlags:[]}));
}
export function buildKitFiles(k:KitInput):{name:string;data:Uint8Array}[]{
  const enc=new TextEncoder(); const j=(v:any)=>enc.encode(JSON.stringify(v,null,2)+'\n');
  return [
    {name:'PROMPT.md',data:enc.encode(buildPrompt(k))},
    {name:'SCHEMA.json',data:enc.encode(SCHEMA_JSON)},
    {name:'kit-manifest.json',data:j({kitVersion:'1.3',...k})},
    {name:'manifest.json',data:j(templateManifest(k))},
    {name:'questions.json',data:j(templateQuestions(k))},
    {name:'explanations.json',data:j(templateExplanations(k))},
    {name:'sources/README.txt',data:enc.encode('参考資料ファイルはこの sources/ フォルダに入っています（添付された場合）。\n問題作成の根拠は原則としてこの資料と、manifest.json の sources に挙げた出典に基づいてください。\n資料にない事実を出典ありのように書かないでください。不明な点は [?] と明記し uncertainFlags に入れてください。\n')},
  ];
}

export const SCHEMA_JSON = JSON.stringify({$schema:'https://json-schema.org/draft/2020-12/schema',title:'gashin shared set bundle v1.0',
  type:'object',required:['manifest','questions','explanations'],
  properties:{manifest:{type:'object',required:['schemaVersion','title','description','sourceType','license','rightsDeclaration']},
  questions:{type:'array',minItems:1,maxItems:200},
  explanations:{type:'array',items:{type:'object',required:['questionId','summary','optionAnalyses'],
    properties:{questionId:{type:'string'},summary:{type:'string'},keyPoints:{type:'array',items:{type:'string'},maxItems:3},
    optionAnalyses:{type:'array',items:{type:'object',required:['label','explanation'],
      properties:{label:{type:'string'},verdict:{type:'string'},explanation:{type:'string'}}}},
    aiAdvice:{type:'string',maxLength:600,description:'AI ADVICE: 1-3 sentences of study advice (generate for every explanation)'},
    yomimono:{description:'Reading column (generate for every explanation): {title,body}, body 200-400 chars; plain string also accepted for compatibility',
      oneOf:[{type:'string',maxLength:1000},
        {type:'object',required:['body'],properties:{title:{type:'string',maxLength:80},body:{type:'string',maxLength:1000}}}]},
    uncertainFlags:{type:'array',items:{type:'string'}}}}}}},null,2);

// --- minimal zip (store) writer + reader (store/deflate) ---
const CRC=(()=>{const t=new Uint32Array(256);for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;t[n]=c>>>0}return t})();
function crc32(d:Uint8Array){let c=0xffffffff;for(const b of d)c=CRC[(c^b)&0xff]^(c>>>8);return (c^0xffffffff)>>>0}
export function zipStore(files:{name:string;data:Uint8Array}[]):Blob{
  const enc=new TextEncoder();const parts:BlobPart[]=[];const central:BlobPart[]=[];let offset=0;
  for(const f of files){const name=enc.encode(f.name);const crc=crc32(f.data);
    const h=new DataView(new ArrayBuffer(30));h.setUint32(0,0x04034b50,true);h.setUint16(4,20,true);
    h.setUint32(14,crc,true);h.setUint32(18,f.data.length,true);h.setUint32(22,f.data.length,true);h.setUint16(26,name.length,true);
    parts.push(h.buffer,name as BlobPart,f.data as BlobPart);
    const c=new DataView(new ArrayBuffer(46));c.setUint32(0,0x02014b50,true);c.setUint16(4,20,true);c.setUint16(6,20,true);
    c.setUint32(16,crc,true);c.setUint32(20,f.data.length,true);c.setUint32(24,f.data.length,true);
    c.setUint16(28,name.length,true);c.setUint32(42,offset,true);
    central.push(c.buffer,name as BlobPart);offset+=30+name.length+f.data.length;}
  const cdSize=central.reduce((s,p)=>s+(p as ArrayBuffer).byteLength??(p as Uint8Array).length,0);
  const end=new DataView(new ArrayBuffer(22));end.setUint32(0,0x06054b50,true);
  end.setUint16(8,files.length,true);end.setUint16(10,files.length,true);end.setUint32(12,cdSize,true);end.setUint32(16,offset,true);
  return new Blob([...parts,...central,end.buffer],{type:'application/zip'});
}
export async function unzipGuarded(file:File):Promise<Map<string,Uint8Array>>{
  if(file.size>LIMITS.zipBytes) throw new Error(`zipが大きすぎます（上限${LIMITS.zipBytes/1048576}MB）`);
  const buf=new Uint8Array(await file.arrayBuffer());const dv=new DataView(buf.buffer);
  let eocd=-1;for(let i=buf.length-22;i>=0;i--){if(dv.getUint32(i,true)===0x06054b50){eocd=i;break}}
  if(eocd<0) throw new Error('zip形式ではありません');
  const count=dv.getUint16(eocd+10,true);let off=dv.getUint32(eocd+16,true);
  if(count>LIMITS.files) throw new Error('ファイル数が多すぎます');
  const out=new Map<string,Uint8Array>();let expanded=0;const dec=new TextDecoder();
  for(let n=0;n<count;n++){
    if(dv.getUint32(off,true)!==0x02014b50) throw new Error('zip中央ディレクトリ不正');
    const method=dv.getUint16(off+10,true),csize=dv.getUint32(off+20,true),usize=dv.getUint32(off+24,true);
    const nlen=dv.getUint16(off+28,true),elen=dv.getUint16(off+30,true),clen=dv.getUint16(off+32,true);
    const lho=dv.getUint32(off+42,true);const name=dec.decode(buf.slice(off+46,off+46+nlen));
    if(name.includes('..')||name.startsWith('/')||name.includes('\\')) throw new Error(`不正なパス: ${name}`);
    if(name.endsWith('.zip')) throw new Error('入れ子zipは禁止です');
    if(!/^(manifest\.json|questions\.json|explanations\.json|assets\/[A-Za-z0-9_-]+\.(png|jpe?g|webp))$/.test(name))
      throw new Error(`許可されていないファイル: ${name}`);
    expanded+=usize;if(expanded>LIMITS.expandedBytes) throw new Error('展開後サイズ上限超過');
    if(csize>0&&usize/csize>LIMITS.ratio) throw new Error('圧縮率が高すぎます（zip爆弾対策）');
    const lnlen=dv.getUint16(lho+26,true),lelen=dv.getUint16(lho+28,true);
    const start=lho+30+lnlen+lelen;const comp=buf.slice(start,start+csize);
    let data:Uint8Array;
    if(method===0)data=comp;
    else if(method===8){const ds=new DecompressionStream('deflate-raw');
      data=new Uint8Array(await new Response(new Blob([comp as BlobPart]).stream().pipeThrough(ds)).arrayBuffer());}
    else throw new Error(`未対応の圧縮方式: ${method}`);
    out.set(name,data);off+=46+nlen+elen+clen;
  }
  return out;
}
export function bundleFromZip(files:Map<string,Uint8Array>):Bundle{
  const dec=new TextDecoder();const get=(n:string)=>{const d=files.get(n);if(!d)throw new Error(`${n} がありません`);return JSON.parse(dec.decode(d))};
  return {manifest:get('manifest.json'),questions:get('questions.json'),explanations:get('explanations.json')};
}
