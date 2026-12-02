import { and, desc, eq } from 'drizzle-orm'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import { db } from '../../db/index.ts'
import { safetyFiles, tenders, type SafetyAppointmentItem, type SafetyFileSectionItem, type SafetyHazardItem } from '../../db/schema.ts'
import { generateStructuredJson, generateTextContent, ThinkingLevel, Type } from '../lib/gemini.ts'
import { assertAllowedEnum, cleanText } from '../lib/security.ts'
import { recordAuditLog } from './auditService.ts'
import { retrieveRelevantVaultChunks } from './ragService.ts'
import { getOrCreateProfile, listVaultDocuments } from './vaultService.ts'

export const DEFAULT_OHS_SECTIONS: Array<Omit<SafetyFileSectionItem, 'content' | 'status'>> = [
    { id: 'sec-1', code: 'SF-01', title: 'OHS Policy & Management Commitment (Sec 7)', mode: 'ai' },
    { id: 'sec-2', code: 'SF-02', title: 'COIDA Letter of Good Standing & WCA Registration', mode: 'manual' },
    { id: 'sec-3', code: 'SF-03', title: 'Statutory Legal Appointments Register (OHS Act 85 of 1993)', mode: 'manual' },
    { id: 'sec-4', code: 'SF-04', title: 'Hazard Identification & Risk Assessment (HIRA) Methodology', mode: 'ai' },
    { id: 'sec-5', code: 'SF-05', title: 'Safe Work Procedures (SWP) & Method Statements', mode: 'ai' },
    { id: 'sec-6', code: 'SF-06', title: 'Emergency Preparedness, First Aid & Incident Reporting (GAR 9)', mode: 'ai' },
    { id: 'sec-7', code: 'SF-07', title: 'PPE Matrix, Tool Inspection & Site Induction Register', mode: 'ai' },
    { id: 'sec-8', code: 'SF-08', title: 'Medical Fitness Certificates (Annexure 3) & Competencies', mode: 'manual' },
    { id: 'sec-9', code: 'SF-09', title: 'Subcontractor Management, Working at Heights & Environmental Plan', mode: 'ai' }
]

const EXPERT_SECTION_TEMPLATES: Record<string, string> = {
    'sec-1':
        'OCCUPATIONAL HEALTH & SAFETY POLICY STATEMENT (OHS ACT 85 OF 1993)\n' +
        'Management commits to providing and maintaining, as far as is reasonably practicable, a working environment that is safe and without risk to the health of employees, subcontractors, and site visitors. All personnel must adhere to site induction, HIRA controls, and statutory reporting protocols prior to commencing work. [Requires CEO / Section 16(1) dated wet signature]',
    'sec-4':
        'HIRA METHODOLOGY (BASELINE, ISSUE-BASED & CONTINUOUS)\n' +
        'All tasks are scored using Likelihood (1–5) × Severity (1–5). Scores 1–6 = Low (routine monitoring), 8–12 = Medium (formal SWP & toolbox talk required), 15–25 = High (mandatory permit-to-work, senior supervisor sign-off, and engineered barrier before work starts).',
    'sec-5':
        'SAFE WORK PROCEDURES (SWP)\n' +
        '1. Conduct pre-task DSTI (Daily Safe Task Instruction) with crew.\n' +
        '2. Verify lockout/tagout or isolation certificates where electrical/mechanical plant is present.\n' +
        '3. Maintain housekeeping exclusion zones and barricading around active work.\n' +
        '4. Stop-work authority applies immediately if site conditions deviate from approved HIRA.',
    'sec-6':
        'EMERGENCY PREPAREDNESS & GAR 9 INCIDENT REPORTING\n' +
        'Site Assembly Point: Confirmed at site induction.\n' +
        'Emergency Contacts: EMS 10177 / 112 | Site Safety Officer | Client HSE Representative.\n' +
        'All Section 24 reportable incidents must be notified to the Department of Employment & Labour and Client OHS Agent immediately, preserving scene integrity.',
    'sec-7':
        'PPE & INSPECTION GOVERNANCE\n' +
        'Mandatory Minimum PPE: SABS-approved hard hat, high-visibility vest, steel-toe safety boots, safety glasses, and task-specific gloves/hearing protection. Portable electrical tools, ladders, and harnesses undergo documented monthly colour-coded inspections.',
    'sec-9':
        'SUBCONTRACTOR & ENVIRONMENTAL CONTROLS (CR 7 & NEMA)\n' +
        'All Section 37(2) mandatory agreements must be signed before subcontractor mobilization. Hazardous substances require current 16-section SDS on site, bunded storage, and spill-kit readiness.'
}

const DEFAULT_APPOINTMENT_SKELETONS: Array<Omit<SafetyAppointmentItem, 'id'>> = [
    {
        role: 'Section 16(2) Assistant to CEO',
        regulation: 'OHS Act Section 16(2)',
        personName: '',
        idOrRegNumber: '',
        expiryDate: ''
    },
    {
        role: 'Construction / Site Manager',
        regulation: 'Construction Reg 8(1)',
        personName: '',
        idOrRegNumber: '',
        expiryDate: ''
    },
    {
        role: 'Construction Health & Safety Officer',
        regulation: 'Construction Reg 8(5) (SACPCMP)',
        personName: '',
        idOrRegNumber: '',
        expiryDate: ''
    },
    {
        role: 'SHE Representative',
        regulation: 'OHS Act Section 17',
        personName: '',
        idOrRegNumber: '',
        expiryDate: ''
    },
    {
        role: 'First Aider (Level 1 / Level 2)',
        regulation: 'General Safety Reg 3(4)',
        personName: '',
        idOrRegNumber: '',
        expiryDate: ''
    }
]

function buildInitialSections(): SafetyFileSectionItem[] {
    return DEFAULT_OHS_SECTIONS.map((s) => ({
        ...s,
        status: 'pending',
        content: ''
    }))
}

export async function listSafetyFiles(userId: string) {
    const profile = await getOrCreateProfile(userId)
    return db
        .select()
        .from(safetyFiles)
        .where(and(eq(safetyFiles.userId, userId), eq(safetyFiles.companyId, profile.id)))
        .orderBy(desc(safetyFiles.updatedAt))
}

export async function getSafetyFileById(userId: string, id: number) {
    const [row] = await db
        .select()
        .from(safetyFiles)
        .where(and(eq(safetyFiles.id, id), eq(safetyFiles.userId, userId)))
        .limit(1)
    if (!row) throw new Error('Safety file not found.')
    return row
}

export async function getOrCreateTenderSafetyFile(userId: string, actorEmail: string, tenderId: number) {
    const [tender] = await db
        .select()
        .from(tenders)
        .where(and(eq(tenders.id, tenderId), eq(tenders.userId, userId)))
        .limit(1)
    if (!tender) throw new Error('Tender not found.')

    const [existing] = await db
        .select()
        .from(safetyFiles)
        .where(and(eq(safetyFiles.tenderId, tenderId), eq(safetyFiles.userId, userId)))
        .limit(1)
    if (existing) return existing

    const profile = await getOrCreateProfile(userId, tender.companyId)
    const vaultDocs = await listVaultDocuments(userId, profile.id)
    const coidaDoc = vaultDocs.find((d) => d.category === 'insurance' && d.status !== 'superseded')

    const initialSections = buildInitialSections().map((sec) => {
        if (sec.id === 'sec-2' && coidaDoc) {
            return {
                ...sec,
                status: 'needs_review' as const,
                content: `Linked Knowledge Vault Document: ${coidaDoc.title} (${coidaDoc.fileName})${
                    coidaDoc.docNumber ? ` | Ref: ${coidaDoc.docNumber}` : ''
                }${coidaDoc.expiryDate ? ` | Expiry: ${coidaDoc.expiryDate}` : ''}. Verify Letter of Good Standing covers contract scope.`,
                sourceNote: 'Auto-linked from Company Knowledge Vault',
                updatedAt: new Date().toISOString()
            }
        }
        return sec
    })

    const primaryDirector = profile.directors?.[0]
    const initialAppointments: SafetyAppointmentItem[] = DEFAULT_APPOINTMENT_SKELETONS.map((a, idx) => {
        if (idx === 0 && primaryDirector?.name) {
            return {
                ...a,
                id: `app-${Date.now()}-${idx}`,
                personName: primaryDirector.name,
                idOrRegNumber: primaryDirector.idNumber || ''
            }
        }
        return {
            ...a,
            id: `app-${Date.now()}-${idx}`
        }
    })

    const [created] = await db
        .insert(safetyFiles)
        .values({
            userId,
            companyId: profile.id,
            tenderId,
            title: `${tender.title} — OHS Safety File`,
            clientName: tender.issuingOrganization || '',
            siteLocation: profile.physicalAddress || '',
            contractorName: profile.companyName || '',
            projectScope: tender.title,
            sections: initialSections,
            hazards: [],
            appointments: initialAppointments,
            status: 'draft'
        })
        .returning()

    await recordAuditLog({
        userId,
        actorEmail,
        entityType: 'safety_file',
        entityId: created.id,
        action: 'create_for_tender',
        details: { tenderId, title: created.title }
    })

    return created
}

export async function createSafetyFile(
    userId: string,
    actorEmail: string,
    input: {
        title: string
        clientName?: string
        siteLocation?: string
        contractorName?: string
        projectScope?: string
        tenderId?: number | null
    }
) {
    const profile = await getOrCreateProfile(userId)
    const title = cleanText(input.title, 200)
    if (!title) throw new Error('Safety file title is required.')

    let validTenderId: number | null = null
    if (input.tenderId) {
        const [t] = await db
            .select()
            .from(tenders)
            .where(and(eq(tenders.id, input.tenderId), eq(tenders.userId, userId)))
            .limit(1)
        if (t) validTenderId = t.id
    }

    const [created] = await db
        .insert(safetyFiles)
        .values({
            userId,
            companyId: profile.id,
            tenderId: validTenderId,
            title,
            clientName: cleanText(input.clientName, 180),
            siteLocation: cleanText(input.siteLocation, 220),
            contractorName: cleanText(input.contractorName, 180) || profile.companyName || '',
            projectScope: cleanText(input.projectScope, 1200),
            sections: buildInitialSections(),
            hazards: [],
            appointments: [],
            status: 'draft'
        })
        .returning()

    await recordAuditLog({
        userId,
        actorEmail,
        entityType: 'safety_file',
        entityId: created.id,
        action: 'create',
        details: { title: created.title }
    })

    return created
}

export async function updateSafetyFile(
    userId: string,
    actorEmail: string,
    id: number,
    patch: {
        title?: string
        clientName?: string
        siteLocation?: string
        contractorName?: string
        projectScope?: string
        status?: string
        sections?: SafetyFileSectionItem[]
        hazards?: SafetyHazardItem[]
        appointments?: SafetyAppointmentItem[]
    }
) {
    const existing = await getSafetyFileById(userId, id)

    const nextSections = Array.isArray(patch.sections)
        ? patch.sections.slice(0, 30).map((s, i) => ({
              id: cleanText(s.id || `sec-${i + 1}`, 40),
              code: cleanText(s.code || `SF-0${i + 1}`, 20),
              title: cleanText(s.title, 200),
              mode: assertAllowedEnum(s.mode, ['ai', 'manual'] as const, 'ai'),
              status: assertAllowedEnum(s.status, ['pending', 'ready', 'needs_review'] as const, 'pending'),
              content: typeof s.content === 'string' ? s.content.slice(0, 12000) : '',
              sourceNote: s.sourceNote ? cleanText(s.sourceNote, 240) : undefined,
              updatedAt: s.updatedAt || new Date().toISOString()
          }))
        : existing.sections || []

    const nextHazards = Array.isArray(patch.hazards)
        ? patch.hazards.slice(0, 80).map((h, i) => ({
              id: cleanText(h.id || `haz-${i + 1}`, 40),
              activity: cleanText(h.activity, 200),
              hazard: cleanText(h.hazard, 400),
              likelihood: Math.max(1, Math.min(5, Math.round(Number(h.likelihood || 1)))),
              severity: Math.max(1, Math.min(5, Math.round(Number(h.severity || 1)))),
              control: cleanText(h.control, 600)
          }))
        : existing.hazards || []

    const nextAppointments = Array.isArray(patch.appointments)
        ? patch.appointments.slice(0, 50).map((a, i) => ({
              id: cleanText(a.id || `app-${i + 1}`, 40),
              role: cleanText(a.role, 160),
              regulation: cleanText(a.regulation, 160),
              personName: cleanText(a.personName, 160),
              idOrRegNumber: cleanText(a.idOrRegNumber, 100),
              expiryDate: cleanText(a.expiryDate, 40)
          }))
        : existing.appointments || []

    const readyCount = nextSections.filter((s) => s.status === 'ready').length
    const autoStatus = patch.status
        ? assertAllowedEnum(patch.status, ['draft', 'in_review', 'approved'] as const, 'draft')
        : readyCount === nextSections.length && nextSections.length > 0
        ? 'in_review'
        : existing.status

    const [updated] = await db
        .update(safetyFiles)
        .set({
            title: patch.title !== undefined ? cleanText(patch.title, 200) || existing.title : existing.title,
            clientName: patch.clientName !== undefined ? cleanText(patch.clientName, 180) : existing.clientName,
            siteLocation: patch.siteLocation !== undefined ? cleanText(patch.siteLocation, 220) : existing.siteLocation,
            contractorName: patch.contractorName !== undefined ? cleanText(patch.contractorName, 180) : existing.contractorName,
            projectScope: patch.projectScope !== undefined ? cleanText(patch.projectScope, 1200) : existing.projectScope,
            sections: nextSections,
            hazards: nextHazards,
            appointments: nextAppointments,
            status: autoStatus,
            updatedAt: new Date()
        })
        .where(and(eq(safetyFiles.id, id), eq(safetyFiles.userId, userId)))
        .returning()

    await recordAuditLog({
        userId,
        actorEmail,
        entityType: 'safety_file',
        entityId: id,
        action: 'update',
        details: {
            sectionsReady: readyCount,
            hazardCount: nextHazards.length,
            appointmentCount: nextAppointments.length
        }
    })

    return updated
}

export async function draftSafetySectionWithAi(userId: string, actorEmail: string, id: number, sectionId: string) {
    const file = await getSafetyFileById(userId, id)
    const profile = await getOrCreateProfile(userId, file.companyId)
    const sections = [...(file.sections || [])]
    const targetIdx = sections.findIndex((s) => s.id === sectionId)
    if (targetIdx === -1) throw new Error('Safety file section not found.')
    const target = sections[targetIdx]

    const rag = await retrieveRelevantVaultChunks({
        userId,
        companyId: profile.id,
        query: `${target.title} safety policy OHS COIDA HIRA ${file.projectScope || ''}`,
        topK: 4
    })

    let content = ''
    let sourceNote = 'Grounded in Knowledge Vault & OHS Act 85 of 1993'

    if (process.env.GEMINI_API_KEY) {
        try {
            const ragContext = rag.map((r) => `[${r.metadata?.title || r.sourceType}]: ${r.content.slice(0, 260)}`).join('\n')
            const text = await generateTextContent({
                systemInstruction: `You are a South African SACPCMP-registered Construction Health & Safety Specialist drafting an OHS Safety File section under the OHS Act 85 of 1993 & Construction Regulations 2014.
CRITICAL RULES:
1. Never invent COIDA numbers, SACPCMP registration numbers, medical expiry dates, or staff names not supplied in Contractor Details.
2. Mark placeholders clearly in [brackets] where wet signatures or certificate attachments are still needed.`,
                prompt: `Draft section "${target.code} — ${target.title}".
Contractor: ${file.contractorName || profile.companyName || '[Contractor Name]'}
Client: ${file.clientName || '[Client Name]'}
Site Location: ${file.siteLocation || '[Site Address]'}
Project Scope: ${file.projectScope || '[Project Scope]'}
Vault Snippets:
${ragContext || 'No specific OHS documents indexed in Vault yet.'}

Produce a concise, structured, site-ready OHS section (150-240 words).`,
                thinkingLevel: ThinkingLevel.LOW
            })
            if (text.trim()) {
                content = text.trim()
            }
        } catch (err) {
            console.warn('AI OHS section draft fallback:', err)
        }
    }

    if (!content) {
        const base =
            EXPERT_SECTION_TEMPLATES[target.id] ||
            `${target.title.toUpperCase()}\nPrepared for ${file.contractorName || '[Contractor]'} on ${
                file.projectScope || 'Contract Site'
            }.\n[Verify compliance evidence and attach signed register prior to site access.]`
        content = `${base}\n\nContractor: ${file.contractorName || profile.companyName || '[Pending]'} | Client: ${
            file.clientName || '[Pending]'
        } | Site: ${file.siteLocation || '[Pending]'}`
        sourceNote = 'Standard SA OHS Template (Requires site review & signature)'
    }

    sections[targetIdx] = {
        ...target,
        content,
        status: target.mode === 'ai' ? 'ready' : 'needs_review',
        sourceNote,
        updatedAt: new Date().toISOString()
    }

    return updateSafetyFile(userId, actorEmail, id, { sections })
}

export async function suggestHazardsWithAi(userId: string, actorEmail: string, id: number) {
    const file = await getSafetyFileById(userId, id)
    let suggested: Array<{ activity: string; hazard: string; likelihood: number; severity: number; control: string }> = []

    if (process.env.GEMINI_API_KEY) {
        try {
            const res = await generateStructuredJson<{
                hazards: Array<{ activity: string; hazard: string; likelihood: number; severity: number; control: string }>
            }>({
                systemInstruction:
                    'Generate South African HIRA (Hazard Identification & Risk Assessment) entries tailored strictly to the described project scope and site. Score likelihood 1-5 and severity 1-5.',
                prompt: `Project Scope: ${file.projectScope || file.title}\nSite Location: ${
                    file.siteLocation || 'South Africa'
                }\nReturn 4 high-value practical HIRA hazards with engineering/administrative/PPE controls.`,
                thinkingLevel: ThinkingLevel.LOW,
                responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                        hazards: {
                            type: Type.ARRAY,
                            items: {
                                type: Type.OBJECT,
                                properties: {
                                    activity: { type: Type.STRING },
                                    hazard: { type: Type.STRING },
                                    likelihood: { type: Type.INTEGER },
                                    severity: { type: Type.INTEGER },
                                    control: { type: Type.STRING }
                                }
                            }
                        }
                    }
                }
            })
            suggested = res.hazards || []
        } catch (err) {
            console.warn('HIRA suggestion fallback:', err)
        }
    }

    if (suggested.length === 0) {
        suggested = [
            {
                activity: 'Site Mobilisation & Tool/Material Offloading',
                hazard: 'Struck-by moving vehicle or manual handling strain',
                likelihood: 3,
                severity: 4,
                control: 'High-vis vests, banksman during reversing, team lifting >20 kg, demarcated offloading zone.'
            },
            {
                activity: 'Portable Electrical Equipment & Temporary Power',
                hazard: 'Electric shock / arc fault from damaged leads',
                likelihood: 2,
                severity: 5,
                control: 'Pre-use inspection checklist, Earth Leakage (RCD 30mA), monthly colour-coded test tag.'
            },
            {
                activity: 'Elevated Access / Ladder Work',
                hazard: 'Fall from height / dropped tools',
                likelihood: 3,
                severity: 4,
                control: 'Non-conductive A-frame or podium platform inspected, 3-point contact, tool lanyards, ground exclusion.'
            }
        ]
    }

    const existing = file.hazards || []
    const appended: SafetyHazardItem[] = [
        ...existing,
        ...suggested.map((s, idx) => ({
            id: `haz-${Date.now()}-${idx}`,
            activity: cleanText(s.activity, 200),
            hazard: cleanText(s.hazard, 400),
            likelihood: Math.max(1, Math.min(5, Math.round(Number(s.likelihood || 3)))),
            severity: Math.max(1, Math.min(5, Math.round(Number(s.severity || 3)))),
            control: cleanText(s.control, 600)
        }))
    ]

    return updateSafetyFile(userId, actorEmail, id, { hazards: appended })
}

export async function importExpertOhsTemplates(userId: string, actorEmail: string, id: number) {
    const file = await getSafetyFileById(userId, id)
    const nextSections = (file.sections || []).map((sec) => {
        if (sec.content.trim().length > 0) return sec
        const tpl = EXPERT_SECTION_TEMPLATES[sec.id]
        if (!tpl) return sec
        return {
            ...sec,
            content: `${tpl}\n\nContractor: ${file.contractorName || '[Verify]'} | Client: ${file.clientName || '[Verify]'}`,
            status: 'needs_review' as const,
            sourceNote: 'Expert SA OHS Baseline Library (verify site specifics)',
            updatedAt: new Date().toISOString()
        }
    })

    const nextAppointments =
        (file.appointments || []).length > 0
            ? file.appointments
            : DEFAULT_APPOINTMENT_SKELETONS.map((a, idx) => ({
                  ...a,
                  id: `app-${Date.now()}-${idx}`
              }))

    return updateSafetyFile(userId, actorEmail, id, {
        sections: nextSections,
        appointments: nextAppointments ?? []
    })
}

export async function deleteSafetyFile(userId: string, actorEmail: string, id: number) {
    const existing = await getSafetyFileById(userId, id)
    await db.delete(safetyFiles).where(and(eq(safetyFiles.id, id), eq(safetyFiles.userId, userId)))
    await recordAuditLog({
        userId,
        actorEmail,
        entityType: 'safety_file',
        entityId: id,
        action: 'delete',
        details: { title: existing.title }
    })
}

function wrapLines(text: string, maxChars = 84): string[] {
    const lines: string[] = []
    for (const para of (text || '').replace(/\r/g, '').split('\n')) {
        if (!para.trim()) {
            lines.push('')
            continue
        }
        let curr = ''
        for (const word of para.split(/\s+/)) {
            if ((curr + ' ' + word).trim().length > maxChars) {
                if (curr) lines.push(curr)
                curr = word
            } else {
                curr = curr ? `${curr} ${word}` : word
            }
        }
        if (curr) lines.push(curr)
    }
    return lines
}

export async function generateSafetyFilePdfBuffer(
    userId: string,
    id: number
): Promise<{ file: typeof safetyFiles.$inferSelect; buffer: Buffer }> {
    const file = await getSafetyFileById(userId, id)
    const pdfDoc = await PDFDocument.create()
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica)
    const bold = await pdfDoc.embedFont(StandardFonts.HelveticaBold)

    let page = pdfDoc.addPage([595.28, 841.89])
    let y = 790

    const ensureSpace = (needed: number) => {
        if (y - needed < 56) {
            page = pdfDoc.addPage([595.28, 841.89])
            y = 790
        }
    }

    page.drawText('AUTOM8 OHS SAFETY FILE (ACT 85 OF 1993)', {
        x: 48,
        y,
        size: 10,
        font: bold,
        color: rgb(0.06, 0.46, 0.43)
    })
    y -= 22
    page.drawText(file.title, { x: 48, y, size: 17, font: bold, color: rgb(0.06, 0.09, 0.16) })
    y -= 18
    page.drawText(
        `Contractor: ${file.contractorName || 'N/A'} | Client: ${file.clientName || 'N/A'} | Site: ${file.siteLocation || 'N/A'}`,
        { x: 48, y, size: 9.5, font, color: rgb(0.35, 0.41, 0.48) }
    )
    y -= 14
    page.drawLine({ start: { x: 48, y }, end: { x: 547, y }, thickness: 1, color: rgb(0.85, 0.88, 0.92) })
    y -= 20

    for (const sec of file.sections || []) {
        ensureSpace(48)
        page.drawText(`${sec.code} · ${sec.title} [${sec.status.toUpperCase()}]`, {
            x: 48,
            y,
            size: 11,
            font: bold,
            color: rgb(0.06, 0.09, 0.16)
        })
        y -= 14
        const body = sec.content?.trim() || '[Pending document / wet-signature attachment]'
        for (const line of wrapLines(body, 86)) {
            ensureSpace(16)
            page.drawText(line, { x: 54, y, size: 9.5, font, color: rgb(0.2, 0.25, 0.32) })
            y -= 13
        }
        y -= 10
    }

    if ((file.hazards || []).length > 0) {
        ensureSpace(60)
        page.drawText('HIRA RISK REGISTER', { x: 48, y, size: 12, font: bold, color: rgb(0.06, 0.46, 0.43) })
        y -= 16
        for (const h of file.hazards || []) {
            ensureSpace(36)
            const score = h.likelihood * h.severity
            const rating = score >= 15 ? 'HIGH' : score >= 8 ? 'MEDIUM' : 'LOW'
            page.drawText(`[${rating} ${score}] ${h.activity} — ${h.hazard}`, {
                x: 48,
                y,
                size: 9.5,
                font: bold,
                color: score >= 15 ? rgb(0.75, 0.12, 0.12) : rgb(0.1, 0.14, 0.2)
            })
            y -= 13
            for (const line of wrapLines(`Controls: ${h.control}`, 84)) {
                ensureSpace(14)
                page.drawText(line, { x: 58, y, size: 9, font, color: rgb(0.28, 0.34, 0.42) })
                y -= 12
            }
            y -= 6
        }
    }

    if ((file.appointments || []).length > 0) {
        ensureSpace(60)
        page.drawText('STATUTORY LEGAL APPOINTMENTS', { x: 48, y, size: 12, font: bold, color: rgb(0.06, 0.46, 0.43) })
        y -= 16
        for (const a of file.appointments || []) {
            ensureSpace(24)
            page.drawText(
                `• ${a.role} (${a.regulation}) — Appointee: ${a.personName || '[Unassigned]'} | ID/Reg: ${
                    a.idOrRegNumber || 'N/A'
                } | Exp: ${a.expiryDate || 'None'}`,
                { x: 48, y, size: 9.5, font, color: rgb(0.15, 0.2, 0.28) }
            )
            y -= 15
        }
    }

    const bytes = await pdfDoc.save()
    return { file, buffer: Buffer.from(bytes) }
}
