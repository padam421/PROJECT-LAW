# Nyay Setu — AI Service

Python/Flask microservice behind Nyay Setu's AI features: citizen legal
assistant, advocate research and counsel rehearsal, virtual-court turns,
document extraction, and text-to-speech. It is called by the Express
backend (`AI_SERVICE_URL`, internal port `5000` in the hosted image) and
is not exposed publicly.

> This file replaces an earlier "skeleton/placeholder" description that no
> longer matches `src/` (conversation, advocate, court-review, and RAG
> engines are implemented). Verify module-level claims against the code
> before relying on them.

## Entry point & routes (`src/app.py`)

| Route | Method | Purpose |
|---|---|---|
| `/api/ai/health` | GET | Service status and loaded search counts |
| `/api/ai/chat` | POST | Citizen legal-assistant conversation |
| `/api/ai/court` | POST | Virtual-court simulation turns |
| `/api/ai/advocate/chat` | POST | Advocate research conversation |
| `/api/ai/advocate/rehearsal` | POST | Counsel rehearsal |
| `/api/ai/advocate/documents` | POST | Case-document extraction/research |
| `/api/ai/tts` | GET, POST | Text-to-speech |

Key modules: `src/conversation_engine.py`, `src/advocate_engine.py`,
`src/court_review.py`, `src/rag_engine.py`, `src/portable_search.py`
(SQLite FTS5/BM25), `src/response_language.py`, plus ingestion helpers
(`src/ingest_legal_data.py`, `src/ingest_supreme_court.py`).

## Retrieval profiles

- **Hosted / quick start:** `RAG_BACKEND=sqlite` with
  `requirements-hosted.txt` (Flask, flask-cors, Gunicorn, pypdf) and the
  packaged index in `../data/search/` (24,776 NDPS chunks; see
  `manifest.json`).
- **Local vector profile:** `RAG_BACKEND=chroma` with `requirements.txt`
  (ChromaDB, sentence-transformers, torch, …) and local collection data.

## Run

From the repository root, with the root `.env` configured
(`GEMINI_API_KEY` required for generation):

```powershell
.\.venv\Scripts\python.exe -m pip install -r ai-service/requirements-hosted.txt
$env:RAG_BACKEND = "sqlite"
.\.venv\Scripts\python.exe ai-service/src/app.py   # serves on :5000
```

Regression tests live in the repo-root `tests/` folder
(`python -m unittest discover -s tests -p "test_*.py"`); `pytest.ini`
here points at a local `tests/` folder that does not currently exist.
