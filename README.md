<div align="center">

# Nyay Setu ⚖️

### AI-assisted legal research, advocate workspaces and virtual court practice

One platform for legal assistance, case preparation and courtroom rehearsal.

[![Open Demo](https://img.shields.io/badge/Open_Demo-Nyay_Setu-0f766e?style=for-the-badge)](https://nyay-setu-4aik.onrender.com/)
[![Source Code](https://img.shields.io/badge/Source_Code-PROJECT--LAW-181717?style=for-the-badge&logo=github)](https://github.com/padam421/PROJECT-LAW)
[![Documentation](https://img.shields.io/badge/Read_the_Docs-Project_Guides-1d4ed8?style=for-the-badge)](#documentation)

![JavaScript](https://img.shields.io/badge/JavaScript-ES6%2B-F7DF1E?logo=javascript&logoColor=black)
![Node.js](https://img.shields.io/badge/Node.js-22-339933?logo=nodedotjs&logoColor=white)
![Express](https://img.shields.io/badge/Express-API-000000?logo=express)
![Python](https://img.shields.io/badge/Python-3.11-3776AB?logo=python&logoColor=white)
![Flask](https://img.shields.io/badge/Flask-AI_Service-000000?logo=flask)
![MySQL](https://img.shields.io/badge/MySQL-Persistence-4479A1?logo=mysql&logoColor=white)
![Docker](https://img.shields.io/badge/Docker-Deployment-2496ED?logo=docker&logoColor=white)

[Explore the platform](#explore-the-platform) · [Features](#features) · [Architecture](#architecture) · [Run locally](#run-locally) · [Deployment](#validation-and-deployment) · [Documentation](#documentation)

</div>

## About the project

**Nyay Setu** brings citizen-facing legal assistance, advocate case preparation and interactive courtroom practice into one platform. Users can discuss a legal problem, explore retrieved source passages, find advocates and save their preparation. Advocates can organise client work, research case documents and rehearse submissions in a separate workspace.

The application combines a JavaScript frontend, an Express API and a Python AI service. Its hosted profile packages **24,776 NDPS precedent chunks** for SQLite FTS5/BM25 retrieval; the local vector-search profile supports ChromaDB. Gemini generates contextual responses, with separate review and source checks.

## Explore the platform

| Destination | Link | What you can explore |
| --- | --- | --- |
| Landing website | [Open Nyay Setu](https://nyay-setu-4aik.onrender.com/) | Platform introduction and portal selection |
| User / Client portal | [Open client workspace](https://nyay-setu-4aik.onrender.com/frontend/user/index.html) | Legal assistant, advocate discovery and court preparation |
| Lawyer / Advocate portal | [Open advocate workspace](https://nyay-setu-4aik.onrender.com/frontend/lawyer/index.html) | Research, rehearsal, clients and case management |
| Source repository | [padam421/PROJECT-LAW](https://github.com/padam421/PROJECT-LAW) | Application source and technical documentation |

The same signed-in account can use both public workspaces. Chats remain scoped to the account and workspace. Professional verification and administrator permissions are managed separately. The hosted demo may take time to wake after inactivity; external AI and email services require working credentials and available quota.

## Features

### Citizen legal assistant

- Context-aware conversations with follow-up questions and retrieved source excerpts.
- English, Hindi and Hinglish response handling, with language support in courtroom practice controls.
- Saved chat threads, account-scoped history, JSON export and retry-aware synchronisation.
- Advocate directory with profile browsing and consultation booking workflows.
- Court preparation sessions that can be saved and resumed independently of chats.

### Advocate research and case preparation

- Separate research workspace with account-owned case conversations.
- Case briefs from typed facts and **PDF, DOCX, TXT or CSV** documents.
- Document extraction with explicit size, page and context limits; scanned documents need OCR.
- Research covering chronology, issues, provisions, precedent passages, evidence and next steps.
- Paragraph-level source validation and a separate model review of research responses.
- Counsel rehearsal for defence or prosecution, including bail, charge, cross-examination and final submissions.
- Client, case, appointment, payment-record, review and profile management screens.

### Interactive virtual court

- Representative **Supreme Court, High Court and District Court** practice environments.
- 3D courtroom scenes, animated characters, camera views and quality controls.
- Bench questions, opposing submissions, witness questioning and cross-examination practice.
- Manual witness responses and AI assistance within the hearing flow.
- Pause/resume, saved hearing progress, captions and browser speech support where available.

### Accounts and verification

- Email registration with ownership verification and Google sign-in integration.
- Password sign-in for verified accounts, password reset and revocable sessions.
- HttpOnly session cookies, secure cookies in production and server-side access checks.
- Private workspace storage and protected credential-document routes.
- Administrator verification desk for reviewing professional profiles and documents.

## Architecture

```mermaid
flowchart LR
    Visitor["Citizen / Advocate"] --> Frontend["HTML, CSS and JavaScript portals"]
    Admin["Verification reviewer"] --> Frontend
    Frontend --> API["Node.js + Express API"]
    API --> Auth["Sessions, access checks and email verification"]
    API --> State["Accounts, workspaces and saved conversations"]
    State --> MySQL[("Hosted MySQL-compatible database")]
    API --> AI["Internal Flask AI service"]
    AI --> Search["Precedent retrieval"]
    Search --> SQLite[("Hosted: SQLite FTS5 / BM25")]
    Search --> Chroma[("Local vector profile: ChromaDB")]
    AI --> Gemini["Gemini generation and review"]
```

The hosted Docker image runs Express and the internal Python worker in one service. Express serves the frontend and public API; the AI worker listens internally on port `5000`. Hosted application state and credential uploads use an external MySQL-compatible database. Development can use the file-backed store.

| Layer | Implementation |
| --- | --- |
| Frontend | HTML5, CSS3, vanilla JavaScript, shared components and WebGL courtroom scenes |
| Backend | Node.js 22, Express, cookie parsing, Helmet and request validation |
| Authentication | bcrypt password hashing, JWT sessions, email verification and Google identity verification |
| AI service | Python, Flask, Gemini integration, document extraction and response review |
| Search | Packaged SQLite FTS5/BM25 index; optional local ChromaDB vector profile |
| Persistence | Development JSON store; hosted MySQL-compatible state and conversation storage |
| Email | Resend, Brevo, SendGrid or SMTP, selected through configuration |
| Deployment | Docker, Gunicorn, Render Blueprint and external database |
| Validation | Node test runner, Python unittest and GitHub Actions workflows |

## How the main workflows connect

1. **Sign in:** register and verify email ownership, or use configured Google sign-in.
2. **Choose a workspace:** enter the citizen assistant or advocate research portal.
3. **Prepare the facts:** describe the problem; advocate research also accepts supported documents.
4. **Research:** the AI service retrieves relevant passages and generates a reviewed response.
5. **Practise:** open court preparation or counsel rehearsal using the saved factual context.
6. **Continue later:** account-scoped chats and hearing sessions retain their separate histories.

## Repository structure

```text
PROJECT-LAW/
├── frontend/
│   ├── user/              Citizen portal, assistant and court preparation
│   ├── lawyer/            Advocate workspace, research and rehearsal
│   ├── admin/             Professional verification console
│   └── shared/            Auth, components, chat storage and courtroom engine
├── backend/
│   ├── src/               Express routes, controllers, services and configuration
│   └── package.json       Backend dependencies and start commands
├── ai-service/
│   ├── src/               Flask API, retrieval, conversation and advocate engines
│   ├── requirements.txt   Local vector-search dependency profile
│   └── requirements-hosted.txt  Lightweight SQLite dependency profile
├── data/
│   ├── search/            Packaged precedent index and checksum manifest
│   └── legal_sources/     Statutory source snapshot and metadata
├── database/              MySQL setup and historical schema/migration files
├── docs/                  Setup, deployment, feature notes and technical guides
├── scripts/               Launch, search-index export and deployment smoke checks
├── tests/                 JavaScript and Python regression suites
├── .github/workflows/     Application CI and security workflow definitions
├── .env.example           Environment configuration template
├── Dockerfile             Combined hosted application image
└── render.yaml            Render deployment Blueprint
```

## Run locally

Use **Node.js 22**, **Python 3.11** and npm. The commands below use PowerShell and the packaged SQLite search profile, which does not require downloading embedding models. Cloning requires access to the source repository.

### 1. Install dependencies

```powershell
git clone https://github.com/padam421/PROJECT-LAW.git
cd PROJECT-LAW
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
npm --prefix backend ci
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r ai-service/requirements-hosted.txt
```

If the repository is already on your machine, start from its root and skip the clone commands. Preserve an existing `.env` file instead of copying over it.

### 2. Configure the environment

Edit the root `.env`. Set `JWT_SECRET` to a strong random value and supply a valid `GEMINI_API_KEY` for AI responses. Configure one email provider and its verified sender for actual verification emails. Development without a mail provider prints verification codes to the server console.

| Variable | Purpose |
| --- | --- |
| `JWT_SECRET` | Signs application sessions |
| `GEMINI_API_KEY` | Enables AI generation and review |
| `GOOGLE_CLIENT_ID` | Enables Google sign-in for authorised browser origins |
| `RESEND_API_KEY`, `BREVO_API_KEY` or `SENDGRID_API_KEY` | Choose one HTTPS email provider |
| `MAIL_FROM` | Verified sender address for transactional email |
| `AI_SERVICE_URL` | Internal AI endpoint; locally `http://localhost:5000` |
| `APP_BASE_URL` | Public origin used in email links; locally `http://localhost:3000` |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Verification-desk bootstrap account; explicit password required in production |
| `STATE_STORE` | Set to `mysql` for durable hosted state |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME`, `DB_SSL` | Hosted MySQL-compatible database configuration |

See [`.env.example`](.env.example) and the [authentication setup guide](docs/AUTH_SETUP.md) for the full configuration reference. Keep real credentials in local environment files or the hosting provider's secret settings.

### 3. Start the AI service

In a terminal at the repository root:

```powershell
$env:RAG_BACKEND = "sqlite"
.\.venv\Scripts\python.exe ai-service/src/app.py
```

For the optional ChromaDB profile, install `ai-service/requirements.txt`, provide the local collection data and use `RAG_BACKEND=chroma`. The packaged SQLite index is sufficient for the quick start above.

### 4. Start the web application

In a second terminal at the repository root:

```powershell
$env:AI_AUTOSTART = "false"
npm --prefix backend start
```

Open [the local website](http://localhost:3000/), [client portal](http://localhost:3000/user), [advocate portal](http://localhost:3000/lawyer) or [verification desk](http://localhost:3000/admin). Administrator access requires the configured credentials.

## Validation and deployment

From the repository root, run the existing regression suites:

```powershell
node --test tests/*.test.cjs
.\.venv\Scripts\python.exe -m unittest discover -s tests -p "test_*.py"
```

The [application CI workflow](.github/workflows/ci_cd.yml) defines syntax checks, JavaScript/Python regressions, a MySQL persistence check, Docker build and container route checks. Synthetic provider keys in CI do not establish live AI or email availability.

For hosting, follow the [Render deployment guide](docs/render-deployment.md) and use the root [`Dockerfile`](Dockerfile) and [`render.yaml`](render.yaml). Configure external database, AI, authentication and email settings before deployment.

| Endpoint | Purpose |
| --- | --- |
| `/api/health` | Web API liveness |
| `/api/ready` | Application readiness, including AI and hosted storage connectivity |
| `/api/ai/health` | AI service status and loaded search counts |

After deployment, the smoke script checks the supplied site:

```powershell
python scripts/smoke_deployment.py https://nyay-setu-4aik.onrender.com
```

## Documentation

| Guide | Contents |
| --- | --- |
| [Authentication setup](docs/AUTH_SETUP.md) | Account, session and email configuration |
| [Deployment guide](docs/render-deployment.md) | Render, external database, environment settings and troubleshooting |
| [Conversational assistant](docs/conversational-assistant.md) | Conversation context, source review and saved court sessions |
| [Advocate research workspace](docs/advocate-ndps-workspace.md) | Documents, NDPS research, source audits and counsel rehearsal |
| [Courtroom environments](docs/courtrooms.md) | 3D rooms, witness flow, camera controls and speech behaviour |
| [Advocate directory](docs/user-lawyer-directory.md) | Directory and consultation workflows |
| [Technical guide in Hinglish](docs/hackathon-technical-guide-hinglish.md) | Project explanation for demonstrations and presentations |
| [Code map](docs/hackathon-code-map.md) | Source entry points and historical audit evidence |
| [Viva questions](docs/hackathon-viva-questions.md) | Architecture and implementation discussion |
| [API collection](docs/api_collection.json) | Example API requests |

### Current scope

The [packaged search manifest](data/search/manifest.json) contains **24,776 searchable chunks in the NDPS collection**; the other four configured collections have no packaged documents. This is a chunk count, not a count of judgments. Source review reduces unsupported output but does not establish complete or current legal coverage. Courtroom sessions are educational simulations. Real payment collection is not claimed by the advocate payment-record screens.

## Project feedback

Report reproducible bugs or suggest improvements through [PROJECT-LAW issues](https://github.com/padam421/PROJECT-LAW/issues). Include the affected portal, steps to reproduce and expected behaviour. Use synthetic examples when sharing case information or documents.

Created by **[Padam Kishore](https://github.com/padam421)**.
