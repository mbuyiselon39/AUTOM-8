# Autom8 — Tenderpreneur Automation Suite & Compliance OS

**Product Requirements, System Architecture, Impact Assessment, 22-Table Database Schema & Rollout Plan**

Autom8 is an end-to-end South African **Tender Automation & Compliance Operating System** designed to make businesses **submission-ready, compliant, competitive, and consistently better at winning tenders** — while preserving 100% of the existing Agentflow backend automation engine (`/api/v1/*`, `@flowiseai/agentflow`, `chatflows`).

---

## 1. Impact Assessment & Preservation Guarantees

| Layer | Existing Production-Critical Capability | Preservation Strategy |
|---|---|---|
| **Automation Studio** | `@flowiseai/agentflow` canvas, `/api/v1/nodes`, `/api/v1/chatflows`, PostgreSQL `chatflows` table | Zero modifications to `packages/agentflow` or `/api/v1/*` handlers; mounted identically alongside `/api/autom8/*`. |
| **Core Tender Pipeline** | Vault CRUD, pgvector RAG chunking, multi-file PDF/DOCX/OCR parsing, Gemini briefing & red flags, split-screen HITL review, SBD/ZIP/PDF export, audit logs | Additive extensions only. `computeVaultComplianceCoverage` returns a backward-compatible superset for both `tenderService.ts` and `VaultView.tsx`. |
| **Auth & Multi-Tenancy** | Firebase ID token verification (`requireAuth`) and `userId` scoping on every table & query | All 11 new Suite tables enforce `userId` foreign keys (`users.uid`) and route-level `requireAuth`. |
| **Human-in-the-Loop Integrity** | No fabricated company data, experience, certifications, pricing, or signatures; explicit human confirmation prior to submission | Grounding rules enforce `[REQUIRED FROM USER]` markers on missing facts; Pricing Assistant preserves zero rates until supplied; Submission Assistant requires explicit human confirmation + receipt reference. |

---

## 2. Pain-Point to Feature Matrix (14 Core Automations)

| # | SA Procurement Pain Point | Autom8 Suite Module | Backend / UI Implementation |
|---|---|---|---|
| 1 | Hours spent searching eTenders, municipal, SOE & private portals | **Tender Discovery Engine** | `discoveryService.ts`, `/discovery`, SHA-256 `dedupKey` deduplication, amendment/extension alerts, transparent Fit Score, saved searches, AI Daily Digest, 1-click Import |
| 2 | Dense 100+ page RFPs hiding fatal clauses & briefing rules | **AI Tender Reader & Risk Register** | `tenderService.ts`, `TenderBriefingView.tsx` with `sourcePage`/`sourceClause` citations, mandatory requirements, red flags & scoring rubric |
| 3 | Missed mandatory SBD forms, CIDB, COIDA, or certificates | **Returnables Extractor** | Live checklist of SBD 1, 4, 6.1, CSD, Tax PIN, B-BBEE, CIPC, Director IDs, Banking, Insurance, CVs, References |
| 4 | Unexpected disqualifications from expired Tax PIN / B-BBEE / COIDA | **Compliance Expiry Radar** | `getComplianceExpiryRadar()` in `vaultService.ts`, `VaultView.tsx` Radar tab; flags docs expiring *before* active tender closing dates |
| 5 | Inconsistent company numbers/addresses across SBD forms vs certificates | **Master Data Sync** | `detectMasterDataConflicts()` cross-checks CIPC, CSD `MAAA`, Tax PIN, VAT, and Authorised Signatories before HITL approval |
| 6 | Repetitive manual copying into SBD 1, 4, 6.1 & AcroForms | **Smart Form Autopopulation** | Split-screen HITL `ReviewWorkspaceView.tsx` (Green/Amber/Red confidence), inline edit, Approve, Reject, RAG regenerate, conflict alert |
| 7 | Generic copy-pasted proposals that fail functionality thresholds | **RAG Proposal Writer** | `proposalService.ts`, `ProposalWorkspaceView.tsx` — 14 section types tailored to `municipality` / `government` / `soe` / `private` grounded in pgvector chunks |
| 8 | Rewriting recurring methodologies & HSE plans from scratch | **Proposal Library & Reuse Engine** | Approved sections saved to `proposal_library_sections`, 1-click adapt to new tender, automatic stale detection when cited vault docs expire |
| 9 | BOQ arithmetic errors, missing 15% VAT, or margin underpricing | **Pricing Assistant & Bid/No-Bid** | `pricingService.ts`, `PricingWorkspaceView.tsx` — BOQ extraction (zero fabricated rates), `Qty × Rate` + 15% VAT validation, 3 scenarios, Bid/No-Bid Advisor |
| 10 | Consortium partner delays & work-share % mismatches | **JV / Consortium Workspace** | `jvService.ts`, `JvWorkspaceView.tsx` — 100% work-share gate, partner CSD/Tax/B-BBEE/CIDB/insurance tracking, secure `shareToken` doc requests |
| 11 | Wrong document naming or missing annexures in bid packs | **Submission Pack Builder** | `ExportPackView.tsx` + `exportGenerators.ts` — ordered ZIP / merged PDF, AcroForm fill, DOCX proposal, pre-submission blockers |
| 12 | Missed briefings, clarification cut-offs, and submission deadlines | **Tender Deadline Command Centre** | `commandCentreService.ts`, `DeadlinesView.tsx` — syncs tender + vault expiries, <6h collision detection, RFC-5545 `.ics` calendar export |
| 13 | Portal upload size/naming rejections & missing submission proof | **Submission Assistant** | `getSubmissionWorkspace()` & `recordHumanSubmissionReceipt()` — pre-flight portal validator + human-confirmed receipt audit log |
| 14 | No visibility into why bids win, lose, or get disqualified | **Win / Loss Intelligence** | `AnalyticsView.tsx` — outcome tracking, award values, functionality/price/B-BBEE scores, sector breakdown, AI retrospective |

---

## 3. System Architecture & Stack

- **Frontend**: React 19 + TypeScript + Vite 8 + Tailwind CSS v4 (`Plus Jakarta Sans`, `DM Sans`, `JetBrains Mono`, `tabular-nums`, zero-pill design system), plus integrated `@flowiseai/agentflow`.
- **Backend**: Node.js + Express 5 (`server.ts`, `tsx`) hosting `/api/v1/*` (Agentflow) and `/api/autom8/*` (`autom8Router` + `suiteRouter`).
- **Database & Vector Search**: Cloud SQL PostgreSQL (`europe-west2`) with `pgvector` (`vector(768)`) managed via Drizzle ORM (`/src/db/schema.ts`).
- **AI Engine**: `@google/genai` (`gemini.ts`) with structured JSON schemas, thinking levels, and deterministic heuristic fallbacks.
- **Auth**: Firebase Authentication ID tokens verified server-side via `firebase-admin` (`requireAuth`).

---

## 4. Database Schema (22 Drizzle Tables)

### Core Platform & Vault Tables (11)
1. `users` — Firebase UID, email, role.
2. `company_profiles` — Extended with `billing_address`, `industry_classifications`, `geographic_coverage`, `subscription_tier`, `authorised_signatories`, `master_data_conflicts`.
3. `company_documents` — Versioned compliance docs with expiry, verification, and vectorization flags.
4. `vault_chunks` — `vector(768)` embeddings in Cloud SQL `pgvector` for RAG.
5. `tenders` — Ingested tender pipeline records.
6. `tender_files` — Layout-aware parsed pages, tables, checkboxes, OCR flags, AcroForm fields.
7. `tender_analyses` — Briefing, mandatory requirements, red flags, evaluation criteria, win probability, strategic advice, returnables.
8. `tender_form_fields` — Field-level HITL confidence, citations, and approval audit state.
9. `tender_exports` — Generated ZIP / merged PDF manifests and pre-submission checklist snapshots.
10. `audit_logs` — Immutable actor/action history across all entities.
11. `chatflows` — Existing Agentflow workflows (preserved intact).

### Tenderpreneur Automation Suite Tables (11)
12. `discovered_tenders` — Multi-portal tender notices, SHA-256 `dedup_key`, `amendment_status`, `fit_score`, `fit_reasoning`, `imported_tender_id`.
13. `discovery_saved_searches` — Saved keyword/sector/province/CIDB rules & digest cadence.
14. `compliance_tasks` — Expiry radar renewal tasks (`open`, `in_progress`, `resolved`) linked to docs/tenders.
15. `proposal_library_sections` — Buyer-tailored RAG drafts, `evidence_links`, approval state, version, and stale flags.
16. `tender_pricing_schedules` — BOQ `line_items`, 15% VAT/margin math, `validation_issues`, 3 `scenarios`, `bid_no_bid_recommendation`.
17. `jv_consortiums` — Consortium structure & agreement status per tender.
18. `jv_partners` — Partner work-share %, CSD/Tax/B-BBEE/CIDB/insurance status, `share_token`.
19. `tender_deadlines` — Milestones (closing, briefing, site inspection, clarification, addendum, doc expiry, award, commencement).
20. `tender_submissions` — Portal readiness checks (`naming_valid`, `size_valid`, `order_valid`) & human-confirmed `receipt_reference`.
21. `tender_outcomes` — Won/Lost/Disqualified records, award values, functionality/price/B-BBEE scores, lessons learned.
22. `notifications` — In-app compliance, discovery, and deadline alerts.

---

## 5. Folder Structure

```text
/
├── server.ts                          # Express 5 + Vite middleware / static production server
├── src/
│   ├── db/
│   │   ├── index.ts                   # pg Pool + Drizzle client
│   │   └── schema.ts                  # Complete 22-table Drizzle schema
│   ├── server/
│   │   ├── lib/                       # gemini.ts, storage.ts
│   │   ├── middleware/                # auth.ts (Firebase ID token verification)
│   │   ├── routes/
│   │   │   ├── autom8.ts              # Core Autom8 routes + mounts suiteRouter
│   │   │   ├── suite.ts               # Tenderpreneur Suite REST API (/api/autom8/*)
│   │   │   └── legacy.ts              # Preserved Agentflow /api/v1/* routes
│   │   └── services/
│   │       ├── vaultService.ts        # Vault + Coverage + Master Data Sync + Expiry Radar
│   │       ├── discoveryService.ts    # Multi-portal feed, dedup, fit scoring, digests
│   │       ├── tenderService.ts       # Parsing, analysis, HITL autofill, ZIP/PDF export
│   │       ├── proposalService.ts     # 14-section RAG writer + library reuse + stale check
│   │       ├── pricingService.ts      # BOQ extract, arithmetic/VAT checks, scenarios, Bid/No-Bid
│   │       ├── jvService.ts           # JV consortiums, 100% work-share & partner gates
│   │       ├── commandCentreService.ts# Deadlines + .ics, Submission Validator, Analytics, Overview
│   │       ├── documentParser.ts      # PDF/DOCX/OCR layout parser
│   │       ├── exportGenerators.ts    # pdf-lib AcroForm, DOCX, merged PDF, ZipArchive
│   │       ├── ragService.ts          # pgvector indexing & retrieval
│   │       └── auditService.ts        # Audit trail logger
│   └── client/
│       ├── App.tsx                    # All 14 workspace views + legacy redirects
│       ├── types.ts                   # Shared TypeScript contracts
│       ├── components/
│       │   ├── AppShell.tsx           # Sidebar, 6-step Active Bid nav, Notification bell
│       │   └── AuthGate.tsx           # Firebase sign-in & Autom8 brand identity
│       └── views/
│           ├── CommandOverviewView.tsx
│           ├── DiscoveryView.tsx
│           ├── TendersView.tsx
│           ├── TenderBriefingView.tsx
│           ├── ReviewWorkspaceView.tsx
│           ├── ProposalWorkspaceView.tsx
│           ├── PricingWorkspaceView.tsx
│           ├── JvWorkspaceView.tsx
│           ├── ExportPackView.tsx
│           ├── VaultView.tsx
│           ├── DeadlinesView.tsx
│           ├── AnalyticsView.tsx
│           ├── AutomationStudioView.tsx
│           └── AuditLogView.tsx
└── packages/agentflow/                # Preserved Agentflow visual workflow engine
```

---

## 6. Monetisation Tiers (`company_profiles.subscription_tier`)

- **Free (Starter)**: 1 user, Knowledge Vault setup, compliance health score, discovery preview.
- **Pro (Active Bidder)**: Unlimited tender parsing, smart SBD autofill, Expiry Radar, RAG Proposal Writer, Pricing Assistant, `.ics` Deadline Centre.
- **Team (Bid Office)**: Multi-user workspace, JV/Consortium partner portal, reusable approved proposal library, Win/Loss analytics.
- **Enterprise (Consortium & High-Volume)**: Custom portal connectors, Agentflow webhook automations, SSO/audit export, dedicated Cloud SQL/pgvector isolation.

---

## 7. Migration, Rollout & Regression-Testing Plan

1. **Additive Schema Migration**: Pushed 11 new tables + 6 `company_profiles` columns via `cloudsql.UpdateSchema` and verified all 22 tables in `information_schema.columns`.
2. **Legacy Regression Suite**:
   - Confirm `/api/v1/nodes` returns HTTP 200 and Agentflow Studio renders cleanly at `/automation` (plus legacy redirects `/agentflow`, `/chatflows`, `/canvas`, `/workflows`).
   - Confirm `/api/autom8/*` enforces HTTP 401 when unauthenticated and scopes all queries by `req.user.uid`.
   - Confirm `VaultView`, `TenderBriefingView`, `ReviewWorkspaceView`, and `ExportPackView` retain full functionality alongside new Suite tabs and steps.
3. **Suite Functional Verification**:
   - TypeScript (`npx tsc --noEmit`), Vite production build (`compile_applet`), Prettier & ESLint (`lint_applet`), and live Express 5 HTTP endpoint checks on port 3000.

---

## 8. Product Success KPIs

- **Time-to-First-Draft**: Reduction in SBD + technical draft preparation time (target >70% reduction).
- **Compliance Gate Accuracy**: 100% detection of expired/expiring Vault docs prior to tender closing dates.
- **Zero Unverified Submission**: 100% of bid submissions backed by human-approved fields, Master Data conflict checks, and explicit human receipt confirmation.
- **Win Rate & Functionality Score Lift**: Quarter-over-quarter improvement tracked in `Win / Loss Intel`.
