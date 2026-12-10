"""Verify Gemini chat/language-detection fallbacks and TTS retry behavior."""
import ast
import importlib.util
import json
import sys
import types
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
RAG_SOURCE = ROOT / 'ai-service' / 'src' / 'rag_engine.py'
APP_SOURCE = ROOT / 'ai-service' / 'src' / 'app.py'


def rag_fixture():
    tree = ast.parse(RAG_SOURCE.read_text(encoding='utf-8'))
    engine = next(node for node in tree.body if isinstance(node, ast.ClassDef) and node.name == 'LegalRAGEngine')
    methods = [
        node for node in engine.body
        if isinstance(node, ast.FunctionDef) and node.name in ('call_gemini', 'detect_and_translate_query')
    ]
    clock = types.SimpleNamespace(monotonic=lambda: 100.0, sleep=lambda _: None)
    namespace = {'json': json, 'urllib': urllib, 'time': clock, 'GEMINI_API_KEY': 'synthetic-test-key'}
    exec(compile(ast.Module(body=methods, type_ignores=[]), str(RAG_SOURCE), 'exec'), namespace)
    return type('Engine', (), {
        'call_gemini': namespace['call_gemini'],
        'detect_and_translate_query': namespace['detect_and_translate_query'],
    })()


class _FakeGeminiResp:
    def __init__(self, payload):
        self._payload = payload

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def read(self):
        return json.dumps(self._payload).encode('utf-8')


class ModelAndTtsFallbackTests(unittest.TestCase):
    def test_detect_and_translate_falls_back_across_models_on_503(self):
        engine = rag_fixture()
        urls = []

        def fake_urlopen(req, timeout=15):
            urls.append(req.full_url)
            if len(urls) == 1:
                raise urllib.error.HTTPError(req.full_url, 503, 'unavailable', {}, None)
            return _FakeGeminiResp({
                'candidates': [{
                    'content': {
                        'parts': [{
                            'text': json.dumps({
                                'is_legal': True,
                                'detected_language_code': 'hi',
                                'language_name': 'Hindi',
                                'problem_analysis': 'NDPS bail',
                                'primary_legal_issue': 'Section 37 NDPS bail',
                                'statutory_sections': 'Section 37 NDPS Act',
                                'english_translation': 'NDPS Act bail statutory conditions',
                            })
                        }]
                    }
                }]
            })

        with patch.object(urllib.request, 'urlopen', side_effect=fake_urlopen):
            res = engine.detect_and_translate_query('मुझे एनडीपीएस में जमानत चाहिए')

        self.assertEqual(res['detected_language_code'], 'hi')
        self.assertIn('gemini-3.1-flash-lite', urls[0])
        self.assertIn('gemini-3.5-flash-lite', urls[1])

    def test_chat_call_gemini_skips_removed_404_model_and_falls_back_to_35_lite(self):
        engine = rag_fixture()
        urls = []

        def fake_urlopen(req, timeout=20):
            urls.append(req.full_url)
            if len(urls) <= 2:
                raise urllib.error.HTTPError(req.full_url, 503, 'busy', {}, None)
            return _FakeGeminiResp({'candidates': [{'content': {'parts': [{'text': 'Verified answer'}]}}]})

        with patch.object(urllib.request, 'urlopen', side_effect=fake_urlopen):
            reply = engine.call_gemini('Bail under BNSS')

        self.assertEqual(reply, 'Verified answer')
        self.assertFalse(any('gemini-3.1-flash:' in url for url in urls))
        self.assertTrue(any('gemini-3.5-flash-lite:' in url for url in urls))

    def test_tts_route_retries_once_on_transient_network_error(self):
        stub = types.ModuleType('rag_engine')
        stub.get_rag_engine = lambda: object()
        spec = importlib.util.spec_from_file_location('tts_retry_test_app', APP_SOURCE)
        module = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, {'rag_engine': stub}):
            spec.loader.exec_module(module)
        client = module.app.test_client()

        class FakeAudioResp:
            def __enter__(self):
                return self

            def __exit__(self, *args):
                return False

            def read(self):
                return b'ID3-synthetic-mp3'

        calls = []

        def fake_tts_open(req, timeout=5):
            calls.append(timeout)
            if len(calls) == 1:
                raise urllib.error.URLError('transient socket reset')
            return FakeAudioResp()

        with patch.object(urllib.request, 'urlopen', side_effect=fake_tts_open), patch.object(module.time, 'sleep', return_value=None):
            res = client.post('/api/ai/tts', json={'text': 'नमस्ते', 'language': 'hi'})

        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data, b'ID3-synthetic-mp3')
        self.assertEqual(len(calls), 2)

    def test_chat_and_advocate_engines_pass_bounded_deadline_when_supported(self):
        from conversation_engine import answer as user_answer
        import advocate_engine

        seen_deadlines = []

        class DeadlineEngine:
            collections = {}

            def detect_and_translate_query(self, query, preferred_lang=None):
                return {'detected_language_code': 'en', 'language_name': 'English', 'is_legal': True, 'english_translation': query}

            def search_precedents(self, query, top_k=4):
                return []

            def call_gemini(self, prompt, system, temperature=0.2, json_output=False, profile=None, response_schema=None, deadline=None):
                seen_deadlines.append((profile, deadline))
                if profile == 'advocate':
                    if 'paragraphs_to_audit' in prompt:
                        return json.dumps({'paragraph_reviews': [{'id': '0:0', 'paragraph': {'text': 'Preserve original FIR and seizure memo dates.', 'kind': 'analysis', 'citations': []}, 'facts_match': True, 'evidence_supported': True}], 'checks': {k: True for k in advocate_engine.CHECKS}})
                    return json.dumps({'sections': [{'key': 'next_steps', 'title': 'Next Steps', 'paragraphs': [{'text': 'Preserve original FIR and seizure memo dates.', 'kind': 'analysis', 'citations': []}]}], 'checks': {k: True for k in advocate_engine.CHECKS}})
                return json.dumps({'message': 'Practical next steps carefully preserved for checking with local lawyer.', 'source_ids': [], 'visual': None, 'checks': {'answers_question': True, 'facts_match': True, 'evidence_supported': True, 'language_matches': True, 'useful_without_local_sources': True, 'balanced_detail': True}})

        eng = DeadlineEngine()
        msg, _ = user_answer(eng, 'Simple question?', language='en')
        self.assertIn('Practical next steps', msg)
        adv_msg, _ = advocate_engine.answer(eng, 'Check NDPS memo dates', language='en', chat_history=[{'sender': 'user', 'text': 'Earlier facts'}])
        self.assertIn('Preserve original FIR', adv_msg)
        self.assertTrue(len(seen_deadlines) >= 4)
        self.assertTrue(all(dl is not None for _, dl in seen_deadlines))


if __name__ == '__main__':
    unittest.main()
