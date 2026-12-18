<div align="center">

# ⚖️ Nyay Setu (LegalConnect)

### AI-assisted legal research, advocate workspaces & virtual courtroom practice

One platform for citizen legal assistance, advocate case preparation, and interactive courtroom rehearsal — built for the Indian legal context.

[![Live Demo](https://img.shields.io/badge/Live_Demo-Nyay_Setu-0f766e?style=for-the-badge)](https://nyay-setu-4aik.onrender.com/)
[![Source](https://img.shields.io/badge/Source-PROJECT--LAW-181717?style=for-the-badge&logo=github)](https://github.com/padam421/PROJECT-LAW)
[![CI](https://github.com/padam421/PROJECT-LAW/actions/workflows/ci_cd.yml/badge.svg)](https://github.com/padam421/PROJECT-LAW/actions/workflows/ci_cd.yml)

![JavaScript](https://img.shields.io/badge/JavaScript-ES6%2B-F7DF1E?logo=javascript&logoColor=black)
![Node.js](https://img.shields.io/badge/Node.js-22-339933?logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-4-000000?logo=express)
![Python](https://img.shields.io/badge/Python-3.11-3776AB?logo=python&logoColor=white)
![Flask](https://img.shields.io/badge/Flask-AI_Service-000000?logo=flask)
![MySQL](https://img.shields.io/badge/MySQL-Persistence-4479A1?logo=mysql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Render-2496ED?logo=docker&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)

**[Live demo](https://nyay-setu-4aik.onrender.com/)** · [Client portal](https://nyay-setu-4aik.onrender.com/frontend/user/index.html) · [Advocate portal](https://nyay-setu-4aik.onrender.com/frontend/lawyer/index.html)

> The hosted demo runs on a free tier and may take a moment to wake after inactivity. AI and email features require working provider credentials/quota.

</div>

> ⚠️ **Legal disclaimer:** Nyay Setu provides AI-generated legal *information* for education and preparation. It is **not legal advice** and does not create a lawyer–client relationship. Verify all output against primary sources and consult a qualified advocate for advice on a real matter. Courtroom sessions are educational simulations.

## Table of contents

- [About](#about) · [Features](#features) · [Architecture](#architecture) · [Tech stack](#tech-stack)
- [Run locally](#run-locally) · [Environment variables](#environment-variables) · [API overview](#api-overview)
- [Repository structure](#repository-structure) · [Testing & deployment](#testing--deployment)
- [Documentation](#documentation) · [Roadmap](#roadmap) · [Contributing](#contributing) · [License](#license) · [Author](#author)

## About

**Nyay Setu** brings citizen-facing legal assistance, advocate case preparation, and interactive courtroom practice into one platform. Citizens can discuss a legal problem, explore retrieved source passages, find advocates, and save their preparation. Advocates get a separate workspace to organise client work, research case documents, and rehearse submissions.

The hosted profile packages **24,776 NDPS precedent chunks** (see [`data/search/manifest.json`](data/search/manifest.json)) for SQLite FTS5/BM25 retrieval; a local vector-search profile supports ChromaDB. Gemini generates contextual responses, with separate review and source checks. That is a chunk count, not a count of judgments, and the other four configured collections currently have no packaged documents — coverage is therefore partial, not complete or guaranteed current.

## Features

| Area | What's implemented |
|---|---|
| 🧑‍⚖️ Citizen assistant | Context-aware conversations with follow-ups and retrieved source excerpts; English / Hindi / Hinglish handling; saved, account-scoped chat threads with JSON export |
| 🔍 Advocate research | Case briefs from typed facts and PDF/DOCX/TXT/CSV documents (with size/page/context limits; scans need OCR); chronology, issues, provisions, precedent passages, evidence and next steps; paragraph-level source validation plus a separate model review |
| 🎭 Counsel rehearsal | Defence/prosecution rehearsal covering bail, charge, cross-examination, and final submissions |
| 🏛️ Virtual court | Representative Supreme Court, High Court, and District Court practice environments; 3D scenes, animated characters, camera views; bench questions, opposing submissions, witness questioning; pause/resume, saved progress, captions, browser speech where available |
| 👥 Directory & booking | Advocate directory with profile browsing and consultation-booking workflows; client, case, appointment, payment-record, review, and profile screens (payment *records* only — no real payment collection is claimed) |
| 🔐 Accounts & verification | Email registration with OTP ownership verification, Google sign-in, password reset, revocable sessions, HttpOnly cookies (secure in production), server-side access checks, admin verification desk for professional profiles/documents |

## Architecture

```mermaid
flowchart LR
    Visitor["Citizen / Advocate"] --> Frontend["HTML, CSS & vanilla JS portals"]
    Admin["Verification reviewer"] --> Frontend
    Frontend --> API["Node.js 22 + Express API"]
    API --> Auth["Sessions, access checks, email verification"]
    API --> State["Accounts, workspaces, saved conversations"]
    State --> MySQL[("Hosted MySQL-compatible DB")]
    API --> AI["Internal Flask AI service :5000"]
    AI --> Search["Precedent retrieval"]
    Search --> SQLite[("Hosted: SQLite FTS5 / BM25")]
    Search --> Chroma[("Local profile: ChromaDB")]
    AI --> Gemini["Gemini generation & review"]
```

The hosted Docker image runs Express and the internal Python worker in one service: Express serves the frontend and public API, the AI worker listens internally on port `5000`, and hosted state/credential uploads use an external MySQL-compatible database. Local development can use the file-backed store.

## Tech stack

| Layer | Implementation |
|---|---|
| Frontend | HTML5, CSS3, vanilla JavaScript, shared components, WebGL/3D courtroom scenes |
| Backend | Node.js 22, Express 4, Helmet, CORS, compression, Morgan, Multer |
| Auth | bcryptjs password hashing, JWT sessions, email OTP verification, Google identity verification (`google-auth-library`) |
| AI service | Python 3.11, Flask, Gemini integration, `pypdf` document extraction, response review |
| Search | Packaged SQLite FTS5/BM25 index (hosted); optional ChromaDB + sentence-transformers profile (local) |
| Persistence | Development JSON store; hosted MySQL-compatible state (`mysql2`) |
| Email | Resend, Brevo, SendGrid, or SMTP (Nodemailer), selected by configuration |
| Deployment | Docker (Node 22 + Python venv, `tini`), Gunicorn, Render Blueprint, PM2 (`ecosystem.config.js`) for local multi-process runs |
| Validation | Node test runner (`.cjs` suites), Python `unittest`, GitHub Actions CI + security scan |

## Run locally

Prerequisites: **Node.js 22**, **Python 3.11**, npm. Commands below use PowerShell and the packaged SQLite profile (no embedding-model download). On macOS/Linux, use `cp .env.example .env`, `python3 -m venv .venv`, and `.venv/bin/python` equivalents.

```powershell
git clone https://github.com/padam421/PROJECT-LAW.git
cd PROJECT-LAW
if (-not (Test-Path .env)) { Copy-Item .env.example .env }   # preserve an existing .env
npm --prefix backend ci
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r ai-service/requirements-hosted.txt
```

Edit the root `.env` (see below), then start both services in separate terminals:

```powershell
# Terminal 1 — AI service
$env:RAG_BACKEND = "sqlite"
.\.venv\Scripts\python.exe ai-service/src/app.py

# Terminal 2 — web app (backend/package.json: "start" = node src/server.js, "dev" = nodemon)
$env:AI_AUTOSTART = "false"
npm --prefix backend start        # or: npm --prefix backend run dev
```

Open [localhost:3000](http://localhost:3000/) — `/user` (client), `/lawyer` (advocate), `/admin` (verification desk; requires configured admin credentials). For the optional ChromaDB profile, install `ai-service/requirements.txt`, provide the local collection data, and set `RAG_BACKEND=chroma`.

## Environment variables

Names only — copy [`.env.example`](.env.example) to `.env` and fill in your own values. Never commit real credentials.

| Variable | Purpose |
|---|---|
| `PORT`, `NODE_ENV` | Web port; `production` enables fail-fast checks + secure cookies |
| `JWT_SECRET`, `JWT_EXPIRES_IN`, `BCRYPT_ROUNDS` | Session signing and password hashing |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Verification-desk bootstrap (explicit password required in production) |
| `SEED_DEMO_DATA`, `DEMO_REGISTRATION_ENABLED` | Demo seeding / demo advocate accounts (keep off in production) |
| `GEMINI_API_KEY` | AI generation and review |
| `GOOGLE_CLIENT_ID` | Google sign-in for authorised browser origins |
| `RESEND_API_KEY` / `BREVO_API_KEY` / `SENDGRID_API_KEY`, `MAIL_FROM` | One HTTPS email provider + verified sender |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` | SMTP alternative (e.g. Gmail App Password) |
| `APP_BASE_URL`, `AI_SERVICE_URL`, `AI_AUTOSTART` | Public origin for email links; internal AI endpoint; AI auto-start toggle |
| `COOKIE_SECURE`, `COOKIE_SAMESITE` | Session-cookie hardening |
| `STATE_STORE`, `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_SSL` | `mysql` durable hosted state + database connection |
| `RAG_BACKEND` | `sqlite` (hosted/quick-start) or `chroma` (local vector profile) |

Without a mail provider, development prints verification codes to the server console. See [`docs/AUTH_SETUP.md`](docs/AUTH_SETUP.md).

## API overview

Express mounts all routes under `/api` (`backend/src/routes/`); the Flask service exposes the AI endpoints internally.

| Group | Endpoints (selected) |
|---|---|
| Health | `GET /api/health` · `GET /api/ready` · `GET /api/ai/health` · `GET /api/public-config` |
| Auth | `POST /api/auth/register-initiate` · `register-complete` · `login` · `google` · `otp/verify` · `forgot-password` · `reset-password` · `GET /api/auth/session` · `POST /api/auth/logout` · device/session management under `/api/auth/devices`, `/api/auth/sessions` |
| AI | `POST /api/ai/chat` · `POST /api/ai/court` · `POST /api/ai/tts` (Flask also: `/api/ai/advocate/chat`, `/api/ai/advocate/rehearsal`, `/api/ai/advocate/documents`) |
| Lawyers & consultations | `GET /api/lawyers` · `GET /api/lawyers/:id` · `POST /api/consultations/book` · `PATCH /api/consultations/:id/status` · verification/document routes under `/api/lawyer/…` |
| Workspace & admin | `GET/PUT /api/state[/:collection]` · `GET /api/notifications` · `GET /api/admin/queue` · `POST /api/admin/decide/:lawyerId` · `GET /api/payments/export.csv` |

## Repository structure

```text
PROJECT-LAW/
├── frontend/            # user/ (citizen), lawyer/ (advocate), admin/ (verification), shared/, assets/
├── backend/             # Express API — src/server.js entry, src/routes|controllers|services|config
├── ai-service/          # Flask AI — src/app.py entry, retrieval/conversation/advocate engines
│   ├── requirements.txt         # local ChromaDB/vector profile
│   └── requirements-hosted.txt  # lightweight SQLite profile (hosted)
├── data/                # search/ packaged precedent index + manifest, legal_sources/
├── database/            # MySQL setup, schema/, migrations/, seeders/ (historical + setup)
├── docs/                # setup, deployment, feature and technical guides
├── scripts/             # launch helpers, search-index export, deployment smoke check
├── tests/               # Node (.cjs) + Python regression suites
├── .github/workflows/   # ci_cd.yml, security_scan.yml, keep_alive.yml
├── Dockerfile           # combined hosted image (Express + internal AI worker)
├── render.yaml          # Render Blueprint
└── .env.example         # environment template (placeholders only)
```

## Testing & deployment

```powershell
node --test tests/*.test.cjs
.\.venv\Scripts\python.exe -m unittest discover -s tests -p "test_*.py"
python scripts/smoke_deployment.py https://nyay-setu-4aik.onrender.com
```

CI ([`.github/workflows/ci_cd.yml`](.github/workflows/ci_cd.yml)) runs syntax checks, JS/Python regressions against a MySQL service, a Docker build, and container route checks; [`security_scan.yml`](.github/workflows/security_scan.yml) runs `npm audit` and a committed-secret guard. Synthetic CI keys do not establish live AI/email availability. Hosting: follow [`docs/render-deployment.md`](docs/render-deployment.md) with the root `Dockerfile`/`render.yaml`, configuring the external database, AI, auth, and email settings first.

## Documentation

| Guide | Contents |
|---|---|
| [Authentication setup](docs/AUTH_SETUP.md) | Accounts, sessions, email configuration |
| [Deployment guide](docs/render-deployment.md) | Render, external database, env settings, troubleshooting |
| [Conversational assistant](docs/conversational-assistant.md) | Conversation context, source review, saved court sessions |
| [Advocate research workspace](docs/advocate-ndps-workspace.md) | Documents, NDPS research, source audits, rehearsal |
| [Courtroom environments](docs/courtrooms.md) | 3D rooms, witness flow, camera and speech behaviour |
| [Advocate directory](docs/user-lawyer-directory.md) | Directory and consultation workflows |
| [Technical guide (Hinglish)](docs/hackathon-technical-guide-hinglish.md) · [Code map](docs/hackathon-code-map.md) · [Viva questions](docs/hackathon-viva-questions.md) | Demonstration/presentation material |

## Roadmap

- [ ] Populate the remaining precedent collections (writ, murder, UAPA, POCSO) beyond the packaged NDPS corpus
- [ ] OCR for scanned case documents
- [ ] Move large presentation/model assets out of the repo (releases or Git LFS) to slim clones
- [ ] Fill in `docs/api_collection.json` with example requests

## Contributing

Issues and pull requests are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md). Please use synthetic examples only; never paste real case details, documents, or credentials. For security issues, see [SECURITY.md](SECURITY.md) instead of opening a public issue.

## License

MIT — see [LICENSE](LICENSE).

## Author

**Padam Kishore** — B.Tech CSE (AI & ML), Sir Padampat Singhania University, Udaipur.

[GitHub](https://github.com/padam421) · [LinkedIn](https://www.linkedin.com/in/padam-kishore-031b8b377/)
