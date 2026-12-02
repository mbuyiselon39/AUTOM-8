import crypto from 'node:crypto'
import { and, desc, eq } from 'drizzle-orm'
import { Router } from 'express'
import { db } from '../../db/index.ts'
import { chatflows } from '../../db/schema.ts'
import { generateStructuredJson, generateTextContent, ThinkingLevel, Type } from '../lib/gemini.ts'
import { cleanText, escapeXml, sanitizeErrorMessage, validateFlowDataJson, validateSafeExternalUrl } from '../lib/security.ts'
import { type AuthRequest, requireAuth } from '../middleware/auth.ts'
import { recordAuditLog } from '../services/auditService.ts'
import { getOrCreatePricingSchedule } from '../services/pricingService.ts'
import { retrieveRelevantVaultChunks } from '../services/ragService.ts'
import { getTenderDetail } from '../services/tenderService.ts'
import { computeVaultComplianceCoverage, getOrCreateProfile, listVaultDocuments } from '../services/vaultService.ts'

const AGENTFLOW_NODES = [
    {
        name: 'startAgentflow',
        label: 'Tender Trigger',
        version: 1.4,
        type: 'Start',
        category: 'Tender Flows',
        description: 'Starts a tender automation pipeline from a bid workspace, command prompt, or RFP upload',
        color: '#7EE787',
        hideInput: true,
        baseClasses: ['Start'],
        inputs: [
            {
                label: 'Trigger Mode',
                name: 'startInputType',
                type: 'options',
                default: 'chatInput',
                options: [
                    { label: 'Tender Command Prompt', name: 'chatInput' },
                    { label: 'Structured Bid Event', name: 'formInput' }
                ]
            },
            {
                label: 'Reset Session Context',
                name: 'startEphemeralMemory',
                type: 'boolean',
                optional: true,
                default: false
            }
        ],
        outputAnchors: [{ id: 'start-output-0', name: 'start', label: 'Start', type: 'start' }]
    },
    {
        name: 'retrieverAgentflow',
        label: 'Vault RAG Retriever',
        version: 1.0,
        type: 'Retriever',
        category: 'Tender Flows',
        description: 'Searches active Company Knowledge Vault embeddings (CIPC, Tax PIN, CSD, B-BBEE, CIDB, CVs, Past Proposals)',
        color: '#B8B5FF',
        baseClasses: ['Retriever'],
        inputs: [
            {
                label: 'Vault Search Query',
                name: 'retrieverQuery',
                type: 'string',
                rows: 2,
                acceptVariable: true
            }
        ],
        outputAnchors: [{ id: 'retriever-output-0', name: 'output', label: 'Vault Evidence', type: 'string' }]
    },
    {
        name: 'agentAgentflow',
        label: 'Tender Compliance Agent',
        version: 2.2,
        type: 'Agent',
        category: 'Tender Flows',
        description: 'Autonomous SA procurement agent checking SBD 1/4/6.1, CIDB, B-BBEE, Tax PIN & disqualification risks',
        color: '#4DD0E1',
        baseClasses: ['Agent'],
        inputs: [
            {
                label: 'Model',
                name: 'agentModel',
                type: 'asyncOptions',
                loadMethod: 'listModels',
                loadConfig: true
            },
            {
                label: 'Tender Agent Instructions',
                name: 'agentMessages',
                type: 'string',
                rows: 4,
                optional: true,
                acceptVariable: true
            }
        ],
        outputAnchors: [{ id: 'agent-output-0', name: 'output', label: 'Findings', type: 'string' }]
    },
    {
        name: 'llmAgentflow',
        label: 'Proposal & SBD Drafter',
        version: 1.1,
        type: 'LLM',
        category: 'Tender Flows',
        description: 'Drafts evidence-backed technical methodology, executive summary, or SBD returnable answers from Vault',
        color: '#64B5F6',
        baseClasses: ['LLM'],
        inputs: [
            {
                label: 'Model',
                name: 'llmModel',
                type: 'asyncOptions',
                loadMethod: 'listModels',
                loadConfig: true
            },
            {
                label: 'Drafting Prompt Template',
                name: 'llmUserMessage',
                type: 'string',
                rows: 4,
                optional: true,
                acceptVariable: true
            }
        ],
        outputAnchors: [{ id: 'llm-output-0', name: 'output', label: 'Draft', type: 'string' }]
    },
    {
        name: 'conditionAgentflow',
        label: 'Compliance Gate',
        version: 1.0,
        type: 'Condition',
        category: 'Tender Flows',
        description: 'Mandatory procurement compliance gate (Pass -> Pack Ready / Flag -> Escalate Disqualification Risk)',
        color: '#FFB938',
        baseClasses: ['Condition'],
        inputs: [
            {
                label: 'Gate Rules',
                name: 'conditions',
                type: 'array',
                optional: true
            }
        ],
        outputAnchors: [
            { id: 'cond-output-0', name: '0', label: 'Compliant Pass', type: 'boolean' },
            { id: 'cond-output-1', name: '1', label: 'Compliance Flag', type: 'boolean' }
        ]
    },
    {
        name: 'conditionAgentAgentflow',
        label: 'Bid / No-Bid Router',
        version: 1.0,
        type: 'ConditionAgent',
        category: 'Tender Flows',
        description: 'AI evaluator routing tenders by eligibility, CIDB grade, B-BBEE points & win fit',
        color: '#FF8A65',
        baseClasses: ['ConditionAgent'],
        inputs: [
            {
                label: 'Routing Criteria',
                name: 'conditionAgentInstructions',
                type: 'string',
                rows: 3
            }
        ],
        outputAnchors: [
            { id: 'cond-agent-0', name: '0', label: 'Proceed to Bid', type: 'string' },
            { id: 'cond-agent-1', name: '1', label: 'No-Bid / JV Needed', type: 'string' }
        ]
    },
    {
        name: 'humanInputAgentflow',
        label: 'Officer Sign-Off',
        version: 1.0,
        type: 'HumanInput',
        category: 'Tender Flows',
        description: 'Mandatory human-in-the-loop review checkpoint for pricing, legal declarations & submission sign-off',
        color: '#6E6EFD',
        baseClasses: ['HumanInput'],
        inputs: [{ label: 'Sign-Off Prompt', name: 'humanInputDescription', type: 'string', rows: 2 }],
        outputAnchors: [
            { id: 'human-0', name: 'proceed', label: 'Approve & Sign', type: 'string' },
            { id: 'human-1', name: 'reject', label: 'Return for Edits', type: 'string' }
        ]
    },
    {
        name: 'httpAgentflow',
        label: 'Portal Webhook',
        version: 1.1,
        type: 'HTTP',
        category: 'Tender Flows',
        description: 'Invoke external HTTPS compliance or eTenders notification webhook (SSRF-guarded)',
        color: '#90CAF9',
        baseClasses: ['HTTP'],
        inputs: [
            {
                label: 'Method',
                name: 'httpMethod',
                type: 'options',
                default: 'GET',
                options: [
                    { label: 'GET', name: 'GET' },
                    { label: 'POST', name: 'POST' }
                ]
            },
            { label: 'HTTPS Endpoint URL', name: 'httpUrl', type: 'string', acceptVariable: true }
        ],
        outputAnchors: [{ id: 'http-output-0', name: 'output', label: 'Response', type: 'string' }]
    },
    {
        name: 'customFunctionAgentflow',
        label: 'Scoring Rule',
        version: 1.0,
        type: 'CustomFunction',
        category: 'Tender Flows',
        description: 'Evaluate 80/20 or 90/10 PPPFA scoring weights and margin thresholds',
        color: '#E4B7FF',
        baseClasses: ['CustomFunction'],
        inputs: [{ label: 'Rule Script', name: 'customFunctionJavascript', type: 'code', optional: true }],
        outputAnchors: [{ id: 'fn-output-0', name: 'output', label: 'Score', type: 'string' }]
    },
    {
        name: 'directReplyAgentflow',
        label: 'Compliance Verdict',
        version: 1.0,
        type: 'DirectReply',
        category: 'Tender Flows',
        description: 'Return final cited tender compliance verdict, returnable gaps, or drafted schedule',
        color: '#4DDBBB',
        baseClasses: ['DirectReply'],
        inputs: [{ label: 'Verdict Format', name: 'directReplyMessage', type: 'string', rows: 3, acceptVariable: true }],
        outputAnchors: [{ id: 'reply-output-0', name: 'output', label: 'Verdict', type: 'string' }]
    },
    {
        name: 'stickyNoteAgentflow',
        label: 'Sticky Note',
        version: 1.0,
        type: 'StickyNote',
        category: 'Tender Flows',
        description: 'Bid manager canvas note',
        color: '#FFF59D',
        baseClasses: ['StickyNote'],
        inputs: [{ label: 'Note', name: 'note', type: 'string', rows: 3 }],
        outputAnchors: []
    }
]

const CHAT_MODELS = [
    {
        name: 'gemini-4-hydrogen',
        label: 'Gemini 4 Hydrogen (Autom8 Tender Default)',
        description: 'Large-context compliance, SBD extraction & RAG drafting model',
        category: 'Chat Models'
    }
]

function buildFlowGraphFromSteps(
    steps: Array<{
        nodeName: string
        label: string
        instruction: string
    }>
) {
    const nodes = steps.map((step, idx) => {
        const def = AGENTFLOW_NODES.find((n) => n.name === step.nodeName) || AGENTFLOW_NODES[2]
        const id = `${def.name}_${idx}`
        const inputs: Record<string, unknown> = {}
        if (step.instruction) {
            if (def.name === 'retrieverAgentflow') inputs.retrieverQuery = step.instruction
            else if (def.name === 'llmAgentflow') inputs.llmUserMessage = step.instruction
            else if (def.name === 'humanInputAgentflow') inputs.humanInputDescription = step.instruction
            else if (def.name === 'conditionAgentAgentflow') inputs.conditionAgentInstructions = step.instruction
            else if (def.name === 'directReplyAgentflow') inputs.directReplyMessage = step.instruction
            else inputs.agentMessages = step.instruction
        }
        return {
            id,
            type: 'agentflowNode',
            position: { x: 80 + idx * 310, y: 150 },
            data: {
                id,
                name: def.name,
                label: step.label || def.label,
                version: def.version,
                color: def.color,
                hideInput: def.hideInput || false,
                inputs,
                outputAnchors:
                    def.outputAnchors.length > 0
                        ? def.outputAnchors.map((a, aIdx) => ({ ...a, id: `${id}-output-${aIdx}` }))
                        : [{ id: `${id}-output-0`, name: 'output', label: 'Output', type: 'string' }]
            }
        }
    })

    const edges = nodes.slice(0, -1).map((src, idx) => {
        const tgt = nodes[idx + 1]
        return {
            id: `edge-${src.id}-${tgt.id}`,
            source: src.id,
            sourceHandle: src.data.outputAnchors[0]?.id || `${src.id}-output-0`,
            target: tgt.id,
            targetHandle: tgt.id,
            type: 'agentflowEdge',
            data: {
                sourceColor: src.data.color,
                targetColor: tgt.data.color
            }
        }
    })

    return { nodes, edges }
}

export const TENDER_AGENTFLOW_TEMPLATES = [
    {
        id: 'sbd-compliance-audit',
        name: 'SBD Compliance & Disqualification Auditor',
        description: 'Audits CIPC, SARS Tax PIN, CSD, B-BBEE, COIDA, SBD 1/4/6.1 and flags disqualification risks before bid submission.',
        samplePrompt:
            'Audit this tender for missing SBD returnables, expired Vault certificates, and administrative disqualification risks.',
        flowData: buildFlowGraphFromSteps([
            { nodeName: 'startAgentflow', label: 'Tender Trigger', instruction: '' },
            {
                nodeName: 'retrieverAgentflow',
                label: 'Vault Compliance Lookup',
                instruction: 'CIPC registration, SARS Tax PIN expiry, CSD MAAA number, B-BBEE affidavit/certificate, COIDA, directors ID'
            },
            {
                nodeName: 'agentAgentflow',
                label: 'SBD & Risk Auditor',
                instruction:
                    'Cross-reference tender mandatory requirements against active company Vault documents. Flag any expired docs, SBD gaps, or CIDB mismatches.'
            },
            {
                nodeName: 'conditionAgentflow',
                label: 'Disqualification Gate',
                instruction: 'Check whether all mandatory returnables and valid compliance certificates exist before closing date.'
            },
            {
                nodeName: 'humanInputAgentflow',
                label: 'Bid Officer Sign-Off',
                instruction: 'Human review required on flagged compliance gaps and SBD 4 declarations before submission.'
            },
            {
                nodeName: 'directReplyAgentflow',
                label: 'Audit Verdict',
                instruction: 'Output structured compliance matrix with verified facts, gaps, and remediation actions.'
            }
        ])
    },
    {
        id: 'rag-proposal-drafter',
        name: 'Technical Methodology & Capability RAG Drafter',
        description:
            'Retrieves past projects, key personnel CVs, and certifications from Vault to draft evaluation-aligned tender sections.',
        samplePrompt: 'Draft a scoring-aligned Technical Approach & Methodology referencing our verified past projects and team CVs.',
        flowData: buildFlowGraphFromSteps([
            { nodeName: 'startAgentflow', label: 'Tender Trigger', instruction: '' },
            {
                nodeName: 'retrieverAgentflow',
                label: 'Project & CV RAG',
                instruction: 'Past project references, contract values, team CVs, capability statement, ISO/CIDB certifications'
            },
            {
                nodeName: 'llmAgentflow',
                label: 'Proposal Drafter',
                instruction:
                    'Draft technical methodology aligned strictly to tender functionality evaluation criteria using ONLY verified Vault evidence.'
            },
            {
                nodeName: 'humanInputAgentflow',
                label: 'Technical Lead Review',
                instruction: 'Confirm team allocation, project references, and deliverable timeline.'
            },
            {
                nodeName: 'directReplyAgentflow',
                label: 'Draft Output',
                instruction: 'Return structured technical section with source citations and items needing human verification.'
            }
        ])
    },
    {
        id: 'bid-no-bid-evaluator',
        name: 'Bid / No-Bid Eligibility & CIDB Fit Evaluator',
        description: 'Evaluates CIDB grading, B-BBEE 80/20 or 90/10 competitiveness, pricing margin health, and JV partner necessity.',
        samplePrompt: 'Should we bid on this tender? Evaluate CIDB grade, compliance readiness, capacity fit, and margin risk.',
        flowData: buildFlowGraphFromSteps([
            { nodeName: 'startAgentflow', label: 'Tender Trigger', instruction: '' },
            {
                nodeName: 'retrieverAgentflow',
                label: 'Capability & CIDB Check',
                instruction: 'CIDB grading, geographic coverage, industry classifications, B-BBEE level, financial capacity'
            },
            {
                nodeName: 'conditionAgentAgentflow',
                label: 'Bid / No-Bid Router',
                instruction:
                    'Route to Proceed if mandatory compliance, CIDB grade, and margin criteria pass; otherwise recommend JV or No-Bid.'
            },
            {
                nodeName: 'agentAgentflow',
                label: 'Commercial Risk Advisor',
                instruction: 'Assess pricing schedule issues, compulsory briefing deadlines, and JV consortium options.'
            },
            {
                nodeName: 'directReplyAgentflow',
                label: 'Go / No-Go Verdict',
                instruction: 'Provide clear Bid / Conditional Bid / No-Bid recommendation with evidence.'
            }
        ])
    },
    {
        id: 'pre-submission-pack-gate',
        name: 'Pre-Submission Returnables & Pricing Gate',
        description: 'Final submission-readiness audit verifying form approvals, BOQ arithmetic, VAT 15%, and portal naming/size limits.',
        samplePrompt: 'Run final pre-submission readiness gate across returnable fields, pricing schedule, and compliance documents.',
        flowData: buildFlowGraphFromSteps([
            { nodeName: 'startAgentflow', label: 'Tender Trigger', instruction: '' },
            {
                nodeName: 'agentAgentflow',
                label: 'Returnables & BOQ Checker',
                instruction: 'Inspect unapproved form fields, BOQ zero-rate errors, VAT calculations, and expired certificates.'
            },
            {
                nodeName: 'conditionAgentflow',
                label: 'Pack Blocker Gate',
                instruction: 'Block pack sign-off if any mandatory field is missing or unapproved.'
            },
            {
                nodeName: 'humanInputAgentflow',
                label: 'Authorised Signatory Approval',
                instruction: 'Explicit human confirmation required before generating or submitting final bid pack.'
            },
            {
                nodeName: 'directReplyAgentflow',
                label: 'Submission Sign-Off Report',
                instruction: 'Return blocker-by-blocker checklist for submission officer.'
            }
        ])
    }
]

async function buildTenderAutomationContext(userId: string, query: string, tenderId?: number | null) {
    const profile = await getOrCreateProfile(userId)
    const [coverage, vaultDocs, ragChunks] = await Promise.all([
        computeVaultComplianceCoverage(userId, profile.id),
        listVaultDocuments(userId, profile.id),
        retrieveRelevantVaultChunks({
            userId,
            companyId: profile.id,
            query: query || 'company compliance tax csd bbbee cidb projects capability',
            topK: 8
        })
    ])

    let tenderContextText = 'No specific tender selected — operating across company Vault and active compliance status.'
    let tenderUsed: { id: number; title: string; referenceNumber: string } | null = null

    if (tenderId) {
        const detail = await getTenderDetail(userId, tenderId)
        tenderUsed = {
            id: detail.tender.id,
            title: detail.tender.title,
            referenceNumber: detail.tender.referenceNumber || ''
        }

        let pricingSummary = 'No pricing schedule populated yet.'
        try {
            const schedule = await getOrCreatePricingSchedule(userId, tenderId)
            pricingSummary = `Currency: ${schedule.currency}, Grand Total (incl. ${schedule.vatRate}% VAT): ${
                schedule.grandTotal
            }, Line Items: ${schedule.lineItems?.length || 0}, Validation Issues: ${
                schedule.validationIssues?.length || 0
            }, Bid/No-Bid Verdict: ${schedule.bidNoBidRecommendation?.verdict || 'N/A'}`
        } catch {
            // optional pricing
        }

        const missingFields = detail.formFields.filter((f) => f.status === 'missing' || !f.value?.trim())
        const reviewFields = detail.formFields.filter((f) => f.status === 'needs_review')

        tenderContextText = [
            `Selected Tender #${detail.tender.id}: ${detail.tender.title}`,
            `Reference Number: ${detail.tender.referenceNumber || 'Unspecified'}`,
            `Buyer / Issuing Organ: ${detail.tender.issuingOrganization || 'Unspecified'}`,
            `Closing Date: ${detail.tender.closingDate || 'Unspecified'} | Briefing: ${detail.tender.briefingDate || 'None stated'}`,
            `Win Probability: ${detail.analysis?.winProbability ?? 'Not yet analyzed'}%`,
            `Red Flags (${detail.analysis?.disqualificationRedFlags?.length || 0}): ${JSON.stringify(
                (detail.analysis?.disqualificationRedFlags || []).slice(0, 8)
            )}`,
            `Mandatory Requirements (${detail.analysis?.mandatoryRequirements?.length || 0}): ${JSON.stringify(
                (detail.analysis?.mandatoryRequirements || []).slice(0, 10)
            )}`,
            `Returnable Form Fields: ${detail.formFields.length} total | ${missingFields.length} missing (${missingFields
                .slice(0, 8)
                .map((f) => `${f.formType}:${f.label}`)
                .join(', ')}) | ${reviewFields.length} awaiting human review`,
            `Pricing Schedule: ${pricingSummary}`,
            `Tender Excerpt:\n${detail.files
                .map((f) => f.extractedText || '')
                .join('\n')
                .slice(0, 6000)}`
        ].join('\n')
    }

    const activeDocs = vaultDocs.filter((d) => d.status !== 'superseded')
    const vaultContextText = [
        `Active Company: ${profile.companyName || 'Unnamed Company'} (ID #${profile.id})`,
        `CIPC Reg: ${profile.registrationNumber || 'Missing'} | CSD: ${profile.csdNumber || 'Missing'} (${profile.csdStatus})`,
        `SARS Tax PIN: ${profile.taxPin ? 'Present' : 'Missing'} (${profile.taxComplianceStatus}, Exp: ${profile.taxExpiryDate || 'N/A'})`,
        `B-BBEE: ${profile.bbbeeLevel || 'Missing'} (Exp: ${profile.bbbeeExpiryDate || 'N/A'}) | CIDB: ${profile.cidbGrading || 'N/A'}`,
        `Vault Compliance Health: ${coverage.complianceHealthScore}% | Mandatory Doc Coverage: ${
            coverage.mandatoryCoveragePercent
        }% | Missing Mandatory: ${coverage.missingMandatory.join(', ') || 'None'} | Expired: ${coverage.expiredCount}`,
        `Active Vault Documents (${activeDocs.length}): ${activeDocs
            .slice(0, 15)
            .map((d) => `${d.title} [${d.category}, status=${d.computedStatus}, verified=${d.verified}, exp=${d.expiryDate || 'none'}]`)
            .join('; ')}`,
        `Retrieved Knowledge Vault RAG Snippets:\n${
            ragChunks.length > 0
                ? ragChunks.map((c, idx) => `[Vault Source ${idx + 1}: ${c.metadata?.title || c.sourceType}]\n${c.content}`).join('\n\n')
                : 'No RAG document chunks indexed yet for this company.'
        }`
    ].join('\n')

    return {
        profile,
        coverage,
        activeDocs,
        ragChunks,
        tenderUsed,
        vaultContextText,
        tenderContextText
    }
}

export const flowiseCompatRouter = Router()

// Public component catalog metadata (no user data)
flowiseCompatRouter.get('/nodes', (_req, res) => {
    res.json(AGENTFLOW_NODES)
})

flowiseCompatRouter.get('/nodes/:name', (req, res) => {
    const found = AGENTFLOW_NODES.find((n) => n.name === req.params.name)
    if (!found) {
        res.status(404).json({ error: 'Node not found' })
        return
    }
    res.json(found)
})

flowiseCompatRouter.post('/node-load-method/:nodeName', (_req, res) => {
    res.json(CHAT_MODELS)
})

flowiseCompatRouter.post('/node-config', (_req, res) => {
    res.json([])
})

flowiseCompatRouter.get('/assistants/chatmodels', (_req, res) => {
    res.json(CHAT_MODELS)
})

flowiseCompatRouter.get('/node-icon/:nodeName', (req, res) => {
    const node = AGENTFLOW_NODES.find((n) => n.name === req.params.nodeName)
    const color = /^#[0-9A-Fa-f]{6}$/.test(node?.color || '') ? node!.color : '#0F766E'
    const letter = escapeXml((node?.label || 'A').charAt(0).toUpperCase())
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><rect width="48" height="48" rx="12" fill="${color}"/><text x="24" y="30" text-anchor="middle" font-family="sans-serif" font-size="20" font-weight="700" fill="#0F172A">${letter}</text></svg>`
    res.setHeader('Content-Type', 'image/svg+xml')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.send(svg)
})

// Starter South African Procurement Agentflow Templates
flowiseCompatRouter.get('/tender-templates', requireAuth, (_req, res) => {
    res.json(TENDER_AGENTFLOW_TEMPLATES)
})

// Natural-language Tender Command Execution ("Tell Autom8 what to do")
flowiseCompatRouter.post('/tender-command', requireAuth, async (req: AuthRequest, res) => {
    try {
        const instruction = cleanText(req.body?.instruction, 4000)
        if (!instruction) {
            res.status(400).json({ error: 'Please tell Autom8 what you want it to do with your tender or Vault.' })
            return
        }

        const rawTenderId = req.body?.tenderId
        const tenderId =
            rawTenderId !== undefined && rawTenderId !== null && rawTenderId !== '' ? Number.parseInt(String(rawTenderId), 10) : null
        if (tenderId !== null && (!Number.isFinite(tenderId) || tenderId <= 0)) {
            res.status(400).json({ error: 'Invalid tenderId supplied.' })
            return
        }

        const ctx = await buildTenderAutomationContext(req.user!.uid, instruction, tenderId)

        let answer = ''
        if (process.env.GEMINI_API_KEY) {
            answer = await generateTextContent({
                systemInstruction: `You are Autom8's South African Tender & Procurement Automation Agent.
Execute the user's request strictly using ONLY the provided Active Company Knowledge Vault and Selected Tender data.
CRITICAL HONESTY & COMPLIANCE RULES:
1. NEVER fabricate compliance certificates, Tax PIN status, CIPC registration, CIDB grading, project references, pricing figures, or signatures.
2. Explicitly separate your response into clear sections:
   - **Verified Facts (Vault & Tender)** — citing exact document titles or tender fields
   - **Missing / Expired Items & Compliance Risks**
   - **Executed Output / Recommended Actions** (including human-review reminders before legal or pricing sign-off)
3. Keep output structured, concise, and immediately usable by a South African bid team.`,
                prompt: `User Request: ${instruction}

=== COMPANY KNOWLEDGE VAULT ===
${ctx.vaultContextText}

=== TENDER CONTEXT ===
${ctx.tenderContextText}`,
                thinkingLevel: ThinkingLevel.MEDIUM
            })
        } else {
            answer = [
                `## Tender Command Summary (${ctx.profile.companyName || 'Active Company'})`,
                `Prompt: "${instruction}"`,
                `Vault Health: ${ctx.coverage.complianceHealthScore}% | Missing Mandatory Docs: ${
                    ctx.coverage.missingMandatory.join(', ') || 'None'
                }`,
                ctx.tenderUsed ? `Target Tender: ${ctx.tenderUsed.title} (${ctx.tenderUsed.referenceNumber})` : 'Scope: Company-wide Vault'
            ].join('\n\n')
        }

        await recordAuditLog({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            entityType: 'chatflow',
            entityId: tenderId ? `tender:${tenderId}` : 'tender-command',
            action: 'execute_tender_command',
            details: {
                companyId: ctx.profile.id,
                tenderId,
                instructionPreview: instruction.slice(0, 120)
            }
        })

        res.json({
            answer,
            companyUsed: {
                id: ctx.profile.id,
                companyName: ctx.profile.companyName || 'Unnamed Company'
            },
            tenderUsed: ctx.tenderUsed,
            citations: ctx.ragChunks.map((c) => ({
                title: c.metadata?.title || c.sourceType,
                category: c.metadata?.category || 'vault',
                similarity: Number(c.similarity.toFixed(2))
            }))
        })
    } catch (error) {
        console.error('Tender command execution failed:', error)
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Tender command execution failed') })
    }
})

// Protected user workflows persisted in PostgreSQL
flowiseCompatRouter.get('/chatflows', requireAuth, async (req: AuthRequest, res) => {
    try {
        const rows = await db.select().from(chatflows).where(eq(chatflows.userId, req.user!.uid)).orderBy(desc(chatflows.updatedAt))
        res.json(rows)
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Failed to load workflows') })
    }
})

flowiseCompatRouter.get('/chatflows/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
        const id = cleanText(req.params.id, 120)
        const [row] = await db
            .select()
            .from(chatflows)
            .where(and(eq(chatflows.id, id), eq(chatflows.userId, req.user!.uid)))
            .limit(1)
        if (!row) {
            res.status(404).json({ error: 'Workflow not found' })
            return
        }
        res.json(row)
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Failed to load workflow') })
    }
})

flowiseCompatRouter.post('/chatflows', requireAuth, async (req: AuthRequest, res) => {
    try {
        const id = crypto.randomUUID()
        const name = cleanText(req.body?.name, 160) || 'Untitled Tender Workflow'
        const flowData = validateFlowDataJson(req.body?.flowData)

        const [created] = await db
            .insert(chatflows)
            .values({
                id,
                userId: req.user!.uid,
                name,
                type: cleanText(req.body?.type, 40) || 'AGENTFLOW',
                flowData
            })
            .returning()

        await recordAuditLog({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            entityType: 'chatflow',
            entityId: created.id,
            action: 'create',
            details: { name: created.name }
        })

        res.status(201).json(created)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Failed to create workflow') })
    }
})

flowiseCompatRouter.put('/chatflows/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
        const id = cleanText(req.params.id, 120)
        const [existing] = await db
            .select()
            .from(chatflows)
            .where(and(eq(chatflows.id, id), eq(chatflows.userId, req.user!.uid)))
            .limit(1)

        if (!existing) {
            res.status(404).json({ error: 'Workflow not found' })
            return
        }

        const flowData = req.body?.flowData !== undefined ? validateFlowDataJson(req.body.flowData) : existing.flowData

        const [updated] = await db
            .update(chatflows)
            .set({
                ...(req.body?.name !== undefined ? { name: cleanText(req.body.name, 160) || existing.name } : {}),
                flowData,
                ...(typeof req.body?.deployed === 'boolean' ? { deployed: req.body.deployed } : {}),
                updatedAt: new Date()
            })
            .where(and(eq(chatflows.id, id), eq(chatflows.userId, req.user!.uid)))
            .returning()

        await recordAuditLog({
            userId: req.user!.uid,
            actorEmail: req.user!.email || req.user!.uid,
            entityType: 'chatflow',
            entityId: updated.id,
            action: 'update',
            details: { name: updated.name }
        })

        res.json(updated)
    } catch (error) {
        res.status(400).json({ error: sanitizeErrorMessage(error, 'Failed to update workflow') })
    }
})

flowiseCompatRouter.delete('/chatflows/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
        const id = cleanText(req.params.id, 120)
        await db.delete(chatflows).where(and(eq(chatflows.id, id), eq(chatflows.userId, req.user!.uid)))
        res.json({ success: true })
    } catch (error) {
        res.status(404).json({ error: sanitizeErrorMessage(error, 'Delete failed') })
    }
})

flowiseCompatRouter.post('/agentflowv2-generator/generate', requireAuth, async (req: AuthRequest, res) => {
    try {
        const question = cleanText(req.body?.question, 4000)
        if (!question) {
            res.status(400).json({ error: 'Prompt question is required.' })
            return
        }

        const rawTenderId = req.body?.tenderId
        const tenderId =
            rawTenderId !== undefined && rawTenderId !== null && rawTenderId !== '' ? Number.parseInt(String(rawTenderId), 10) : null
        const ctx = await buildTenderAutomationContext(req.user!.uid, question, tenderId && tenderId > 0 ? tenderId : null)

        let steps: Array<{ nodeName: string; label: string; instruction: string }> = []

        if (process.env.GEMINI_API_KEY) {
            try {
                const generated = await generateStructuredJson<{
                    steps: Array<{
                        nodeName: string
                        label: string
                        instruction: string
                    }>
                }>({
                    systemInstruction: `Generate a South African tender & procurement Agentflow pipeline using ONLY these exact nodeNames:
- startAgentflow
- retrieverAgentflow
- agentAgentflow
- llmAgentflow
- conditionAgentflow
- conditionAgentAgentflow
- humanInputAgentflow
- directReplyAgentflow
Always start with startAgentflow, include Vault RAG or Compliance/Proposal checks tailored to the tender ask, include humanInputAgentflow when legal/pricing/submission review applies, and always end with directReplyAgentflow.`,
                    prompt: `Build a tender automation workflow for: "${question}"
Active Company: ${ctx.profile.companyName || 'Active Company'}
${ctx.tenderUsed ? `Target Tender: ${ctx.tenderUsed.title} (${ctx.tenderUsed.referenceNumber})` : ''}`,
                    responseSchema: {
                        type: Type.OBJECT,
                        properties: {
                            steps: {
                                type: Type.ARRAY,
                                items: {
                                    type: Type.OBJECT,
                                    properties: {
                                        nodeName: { type: Type.STRING },
                                        label: { type: Type.STRING },
                                        instruction: { type: Type.STRING }
                                    }
                                }
                            }
                        }
                    }
                })
                steps = generated.steps || []
            } catch (err) {
                console.warn('Gemini workflow generation fallback:', err)
            }
        }

        if (steps.length === 0) {
            steps = [
                { nodeName: 'startAgentflow', label: 'Tender Trigger', instruction: '' },
                {
                    nodeName: 'retrieverAgentflow',
                    label: 'Vault RAG Lookup',
                    instruction: `Retrieve CIPC, Tax PIN, CSD, B-BBEE & capabilities relevant to: ${question}`
                },
                { nodeName: 'agentAgentflow', label: 'Tender Compliance Agent', instruction: question },
                {
                    nodeName: 'humanInputAgentflow',
                    label: 'Officer Sign-Off',
                    instruction: 'Review compliance facts and pricing before signing.'
                },
                { nodeName: 'directReplyAgentflow', label: 'Compliance Verdict', instruction: 'Deliver cited tender output.' }
            ]
        }

        const graph = buildFlowGraphFromSteps(steps)
        res.json(graph)
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Generation failed') })
    }
})

flowiseCompatRouter.post('/internal-prediction/:id', requireAuth, async (req: AuthRequest, res) => {
    try {
        const id = cleanText(req.params.id, 120)
        const question = cleanText(req.body?.question, 4000)
        const rawTenderId = req.body?.tenderId
        const tenderId =
            rawTenderId !== undefined && rawTenderId !== null && rawTenderId !== '' ? Number.parseInt(String(rawTenderId), 10) : null

        const [flow] = await db
            .select()
            .from(chatflows)
            .where(and(eq(chatflows.id, id), eq(chatflows.userId, req.user!.uid)))
            .limit(1)

        if (!flow) {
            res.status(404).json({ error: 'Workflow not found' })
            return
        }

        const parsed = JSON.parse(flow.flowData || '{"nodes":[]}')
        const nodes: Array<{ id: string; data?: { label?: string; name?: string; inputs?: Record<string, string> } }> = Array.isArray(
            parsed.nodes
        )
            ? parsed.nodes
            : []

        const ctx = await buildTenderAutomationContext(req.user!.uid, question || flow.name, tenderId && tenderId > 0 ? tenderId : null)

        res.setHeader('Content-Type', 'text/event-stream')
        res.setHeader('Cache-Control', 'no-cache')
        res.setHeader('Connection', 'keep-alive')

        const sendEvent = (event: string, data: unknown) => {
            res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
        }

        const nodeInstructions: string[] = []
        let blockedUrlReason: string | null = null

        for (const node of nodes) {
            sendEvent('nextAgentFlow', { nodeId: node.id, status: 'INPROGRESS' })

            if (node.data?.name === 'httpAgentflow' && node.data?.inputs?.httpUrl) {
                try {
                    validateSafeExternalUrl(String(node.data.inputs.httpUrl))
                } catch (err) {
                    const reason = err instanceof Error ? err.message : 'Blocked unsafe webhook URL.'
                    blockedUrlReason = reason
                    sendEvent('nextAgentFlow', { nodeId: node.id, status: 'ERROR', error: reason })
                    continue
                }
            }

            const instr =
                node.data?.inputs?.agentMessages ||
                node.data?.inputs?.llmUserMessage ||
                node.data?.inputs?.retrieverQuery ||
                node.data?.inputs?.humanInputDescription ||
                ''
            if (instr) {
                nodeInstructions.push(`${node.data?.label || node.id}: ${instr}`)
            }

            sendEvent('nextAgentFlow', { nodeId: node.id, status: 'FINISHED' })
        }

        const nodeSummary = nodes.map((n) => `${n.data?.label || n.id} (${n.data?.name || 'node'})`).join(' -> ')

        let answer = ''
        if (blockedUrlReason) {
            answer = `Workflow security guard halted external HTTP node: ${blockedUrlReason}\n\n`
        }

        if (process.env.GEMINI_API_KEY) {
            const generated = await generateTextContent({
                systemInstruction: `You are executing an Autom8 Tender Agentflow pipeline (${nodeSummary}).
Operate strictly on the verified Company Knowledge Vault and Tender data below. Never fabricate compliance, tax status, signatures, or pricing.
Distinguish verified Vault/Tender facts, missing/expired items, and action steps requiring human sign-off.`,
                prompt: `Workflow Name: ${flow.name}
Node Instructions:
${nodeInstructions.join('\n') || 'Standard tender compliance execution'}

User Query: ${question || 'Run tender compliance & readiness check.'}

=== ACTIVE COMPANY KNOWLEDGE VAULT ===
${ctx.vaultContextText}

=== TENDER CONTEXT ===
${ctx.tenderContextText}`
            })
            answer += generated
        } else {
            answer += `Executed pipeline "${flow.name}" for ${ctx.profile.companyName || 'Active Company'} (Health: ${
                ctx.coverage.complianceHealthScore
            }%).`
        }

        sendEvent('token', answer)
        sendEvent('end', { done: true })
        res.end()
    } catch (error) {
        res.status(500).json({ error: sanitizeErrorMessage(error, 'Prediction execution failed') })
    }
})
