<!-- markdownlint-disable MD030 -->

<p align="center">
<img src="./packages/ui/public/logo512.png" width="120">
</p>

<div align="center">

# Autom8 — Tender Automation & Compliance

AI-powered tender automation platform. Ingest RFQs, RFPs and RFBs, extract requirements,
cross-reference your Company Knowledge Vault, advise on compliance and win probability,
auto-populate returnable forms (SBD 1 / 4 / 6.1, pricing schedules), review with a
human-in-the-loop split screen, and export a submission-ready ZIP.

Autom8 is built on the integrated Flowise automation engine (chatflows, agentflows,
assistants, tools, credentials and document stores remain fully functional).

[![GitHub](https://img.shields.io/badge/github-mbuyiselon39%2FAutom8-blue)](https://github.com/mbuyiselon39/Autom8)

</div>

## ✨ Core Features

1. **Company Knowledge Vault** — structured company profile (registration, tax PIN, CSD,
   B-BBEE, banking, directors, project references, team) plus vectorized documents for RAG.
2. **Tender Ingestion & Parsing** — drag-and-drop PDF/DOCX upload with layout-aware parsing
   (page markers, tables, checkboxes preserved).
3. **AI Requirement Analysis & Advisory** — mandatory-requirements checklist, disqualification
   red flags, evaluation-criteria breakdown, strategic win advice and a win-probability score.
4. **Automated Form Filling** — vault → SBD/pricing field mapping with per-field confidence;
   low-confidence fields flagged yellow in the split-screen HITL review UI.
5. **Final Export** — compiled submission ZIP (filled forms, drafted proposal, annexures,
   MANIFEST.txt) in tender-requested order.

## 🏗 Architecture

See [docs/AUTOM8_ARCHITECTURE.md](./docs/AUTOM8_ARCHITECTURE.md) for the full system
architecture, database schema, API surface and folder structure.

```
packages/
  server/   Express + TypeORM API (Flowise engine + Autom8 tender pipeline)
  ui/       React + MUI web app (Tenders, Tender Detail, Review Workspace, Knowledge Vault)
  components/  Flowise node components (unchanged)
  agentflow/   Agentflow engine (unchanged)
  observe/     Observability (unchanged)
```

## ⚡ Quick Start

Prerequisites: Node.js 24 and Bun 1.3.5 (the repository's committed `bun.lock` is the dependency source of truth).

```bash
bun install --frozen-lockfile
bun run build
bun run start
```

Then open http://localhost:3000 — the app lands on **Tenders** by default. The Vite client build is emitted to `dist/client`.

### Autom8 configuration (`.env`)

```bash
# Optional LLM (OpenAI-compatible). Without it, Autom8 runs offline heuristic mode.
AUTOM8_LLM_API_KEY=sk-...
AUTOM8_LLM_BASE_URL=https://api.openai.com/v1
AUTOM8_LLM_MODEL=gpt-4o
AUTOM8_EMBEDDING_MODEL=text-embedding-3-small
# Storage root (default ~/.flowise/autom8)
AUTOM8_STORAGE_PATH=
AUTOM8_LOW_CONFIDENCE_THRESHOLD=0.8
```

### Workflow

1. Open **Knowledge Vault** — complete your company profile and upload compliance
   documents (registration, tax, CSD, B-BBEE, banking, director IDs, CVs…).
2. Open **Tenders** → **New Tender** — add title/reference and drop tender documents.
3. On the tender dashboard click **Analyze** — review the briefing, red flags,
   evaluation criteria and win probability.
4. Click **Autofill**, then **Review** — verify yellow low-confidence fields in the
   split-screen workspace.
5. Click **Export ZIP** — download the submission-ready package.

## 🔌 API

All endpoints are mounted under `/api/v1/tender` and require the standard JWT
(`x-request-from: internal`). See the architecture doc §2.5 for the full route map.

## 📄 License

See [LICENSE.md](./LICENSE.md).
