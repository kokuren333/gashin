#!/usr/bin/env bash
# Static verification of dist/ and site-data/: answer-leakage greps (all must be 0), sizes, page count.
# Usage: bash scripts/verify-static.sh   (run from reader/; DIST=<dir> to check another build output)
set -u
cd "$(dirname "$0")/.."
D=${DIST:-dist}
KEYS='"grading"|answerLabels|answerValuePrinted|acceptedLabelSets|answerSequence|excludedFromScoring|correctOnlyScored|multipleAnswersAccepted'
fail=0
count() { local n; n=$(eval "$1" 2>/dev/null | wc -l); printf '%-6s %s\n' "$n" "$1"; [ "$n" -eq 0 ] || fail=1; }
echo "== leakage greps (hit counts; each must be 0) =="
count "grep -lE '$KEYS' $D/data/*/questions/*.json"
count "grep -lE '$KEYS' $D/data/*/stimuli/*.json $D/data/*/index.json"
count "grep -rlE '$KEYS' --include=index.html $D/*/q"
count "grep -rlE '$KEYS' --include=*.html $D --exclude-dir=data"
count "grep -lE '$KEYS' ../site-data/*/questions/*.json"
count "grep -rlE '$KEYS|\"options\"' ../site-data/ogp"
echo "-- JS bundles: grading field NAMES appear only as code identifiers of the grading logic (informational) --"
grep -lE "$KEYS" $D/_astro/*.js | sed 's/^/   /'
echo "-- JS bundles containing an inlined grading payload (must be 0) --"
count "grep -lE 'answerLabels\":\\[' $D/_astro/*.js"
echo "== grading data present only in grading files (expected >0) =="
grep -lE 'answerLabels|answerValuePrinted' $D/data/*/grading/*.json | wc -l
echo "== OGP provenance: keys fixed; excerpt == first 60 code points of first paragraph =="
node -e '
const fs=require("fs");let hits=0,n=0,coinc=0;
for(const q of fs.readdirSync("../site-data/ogp").filter(d=>fs.statSync(`../site-data/ogp/${d}`).isDirectory())){for(const f of fs.readdirSync(`../site-data/ogp/${q}`)){
 const recs=JSON.parse(fs.readFileSync(`../site-data/ogp/${q}/${f}`)).records;
 const qs=Object.fromEntries(JSON.parse(fs.readFileSync(`../site-data/${q}/questions/${f}`)).questions.map(x=>[x.id,x]));
 for(const r of recs){n++;const keys=Object.keys(r).sort().join(",");
  if(keys!=="excerpt,pageType,qualificationName,questionId,questionLabel,sessionLabel,url"){console.log("unexpected keys",keys);hits++}
  const fp=qs[r.questionId].content.find(b=>b.type==="paragraph");const want=fp?Array.from(fp.text).slice(0,60).join(""):"";
  if(r.excerpt!==want){hits++;console.log("excerpt mismatch",r.questionId)}
  for(const o of qs[r.questionId].options){const t=o.blocks.filter(b=>b.type==="paragraph").map(b=>b.text).join("");if(t.length>=4&&r.excerpt.includes(t))coinc++}}}}
console.log(`records=${n} violations=${hits} (info: stems that coincidentally contain an option string: ${coinc})`);process.exitCode=hits?1:0' || fail=1
echo "== dist metrics =="
echo "html pages: $(find $D -name '*.html' | wc -l)"
echo "question pages: $(find $D/*/q -name index.html | wc -l)"
echo "og jpgs: $(find $D/og -name '*.jpg' | wc -l)"
echo "figure files in dist (must be 0; assets are served from R2): $(find $D/assets -type f 2>/dev/null | wc -l)"
echo "figure files in assets-out (R2 sync source): $(find ../assets-out -type f 2>/dev/null | wc -l)"
du -sh $D | sed 's/^/dist size: /'
du -sh $D/og $D/data ../assets-out 2>/dev/null
echo "RESULT: $([ $fail -eq 0 ] && echo PASS || echo FAIL)"
exit $fail
