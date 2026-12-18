# Contributing to Nyay Setu

Thanks for your interest! This is a student-built project; clear, small,
well-tested changes are the easiest to review.

## Ground rules

- **Synthetic data only.** Never paste real case facts, client documents,
  personal data, passwords, OTPs, or API keys into issues, PRs, or tests.
- AI output here is legal *information*, not legal advice — keep that
  disclaimer intact in UI copy and docs.
- Don't commit large binaries (presentations, 3D models, archives) or
  generated output (test logs, search indexes); ask first about releases/LFS.

## Local setup

See "Run locally" in [README.md](README.md): Node.js 22 + Python 3.11,
`npm --prefix backend ci`, install `ai-service/requirements-hosted.txt`
into a venv, copy `.env.example` to `.env`, then run the AI service
(`ai-service/src/app.py`, `RAG_BACKEND=sqlite`) and the backend
(`npm --prefix backend start`).

## Before opening a pull request

```bash
node --test tests/*.test.cjs
python -m unittest discover -s tests -p "test_*.py"
```

CI additionally runs syntax checks, a MySQL-backed regression pass, a
Docker build, and container route checks (`.github/workflows/ci_cd.yml`),
plus `npm audit` and a committed-secret guard (`security_scan.yml`).

## Pull requests

- One logical change per PR; describe what changed and how you tested it.
- Add or update a regression test in `tests/` for behaviour changes.
- Update the relevant guide in `docs/` when behaviour or setup changes.
