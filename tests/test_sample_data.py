import json, pathlib, unittest
R=pathlib.Path(__file__).resolve().parent.parent
class Sample(unittest.TestCase):
    def test_template_questions(self):
        d=json.loads((R/'sample-data/template-questions.json').read_text())
        self.assertEqual(len(d['questions']),3)
        for q in d['questions']:
            labels=[o['label'] for o in q['options']]
            self.assertTrue(set(q['grading']['answerLabels'])<=set(labels))
            self.assertEqual(len(q['grading']['answerLabels']),q['response']['selectCount'])
    def test_template_explanations(self):
        d=json.loads((R/'sample-data/template-explanations.json').read_text())
        self.assertLessEqual(len(d[0]['keyPoints']),3)
    def test_schemas_parse(self):
        for p in (R/'schemas').glob('*.json'): json.loads(p.read_text())
    def test_configs_parse(self):
        for p in (R/'config/qualifications').glob('*.json'): json.loads(p.read_text())
if __name__=='__main__': unittest.main()
