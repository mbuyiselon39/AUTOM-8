import { PassThrough } from 'node:stream'
import { ZipArchive } from 'archiver'
import { Document, HeadingLevel, Packer, Paragraph, Table, TableCell, TableRow, TextRun, WidthType } from 'docx'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'

export interface FormFieldExportItem {
    formType: string
    formLabel: string
    fieldKey: string
    label: string
    value: string
    confidence: number
    status: string
    mandatory: boolean
    sourceDocument?: string
}

function wrapText(text: string, maxChars = 84): string[] {
    const clean = (text || '').replace(/\r/g, '')
    const paragraphs = clean.split('\n')
    const lines: string[] = []

    for (const para of paragraphs) {
        if (!para.trim()) {
            lines.push('')
            continue
        }
        const words = para.split(/\s+/)
        let current = ''
        for (const w of words) {
            if ((current + ' ' + w).trim().length > maxChars) {
                if (current) lines.push(current)
                current = w
            } else {
                current = current ? `${current} ${w}` : w
            }
        }
        if (current) lines.push(current)
    }
    return lines
}

export async function generateReturnablePdf(params: {
    tenderTitle: string
    referenceNumber: string
    issuingOrganization: string
    formCode: string
    formTitle: string
    fields: FormFieldExportItem[]
}): Promise<Buffer> {
    const pdfDoc = await PDFDocument.create()
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica)
    const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold)

    let page = pdfDoc.addPage([595.28, 841.89])
    let y = 795

    const drawHeader = () => {
        page.drawText('AUTOM8 TENDER RETURNABLE SCHEDULE', {
            x: 48,
            y,
            size: 9,
            font: boldFont,
            color: rgb(0.06, 0.46, 0.43)
        })
        y -= 18
        page.drawText(`${params.formCode} — ${params.formTitle}`, {
            x: 48,
            y,
            size: 16,
            font: boldFont,
            color: rgb(0.06, 0.09, 0.16)
        })
        y -= 16
        page.drawText(
            `Tender: ${params.tenderTitle} | Ref: ${params.referenceNumber || 'N/A'} | Entity: ${params.issuingOrganization || 'N/A'}`,
            {
                x: 48,
                y,
                size: 9,
                font,
                color: rgb(0.35, 0.41, 0.48)
            }
        )
        y -= 14
        page.drawLine({
            start: { x: 48, y },
            end: { x: 547, y },
            thickness: 1,
            color: rgb(0.85, 0.88, 0.92)
        })
        y -= 20
    }

    drawHeader()

    for (const field of params.fields) {
        if (y < 95) {
            page = pdfDoc.addPage([595.28, 841.89])
            y = 795
            drawHeader()
        }

        const statusTag =
            field.status === 'approved' || field.status === 'auto_filled' || field.status === 'edited'
                ? ''
                : field.status === 'missing'
                ? ' [ACTION REQUIRED: MISSING]'
                : ' [VERIFY BEFORE SIGNING]'

        page.drawText(`${field.label}${field.mandatory ? ' *' : ''}${statusTag}`, {
            x: 48,
            y,
            size: 10,
            font: boldFont,
            color:
                field.status === 'missing'
                    ? rgb(0.8, 0.15, 0.15)
                    : field.status === 'needs_review'
                    ? rgb(0.75, 0.45, 0.05)
                    : rgb(0.1, 0.14, 0.2)
        })
        y -= 14

        const valueLines = wrapText(field.value || '________________________________________', 85)
        for (const line of valueLines.slice(0, 10)) {
            if (y < 60) {
                page = pdfDoc.addPage([595.28, 841.89])
                y = 795
            }
            page.drawText(line, {
                x: 56,
                y,
                size: 10,
                font,
                color: rgb(0.15, 0.2, 0.28)
            })
            y -= 13
        }

        y -= 8
    }

    // Signature block for statutory declarations
    if (y < 120) {
        page = pdfDoc.addPage([595.28, 841.89])
        y = 760
    }
    y -= 10
    page.drawLine({
        start: { x: 48, y },
        end: { x: 547, y },
        thickness: 0.8,
        color: rgb(0.8, 0.84, 0.88)
    })
    y -= 20
    page.drawText('AUTHORIZED SIGNATORY DECLARATION (Must be signed manually / digitally prior to submission):', {
        x: 48,
        y,
        size: 9,
        font: boldFont,
        color: rgb(0.2, 0.25, 0.32)
    })
    y -= 26
    page.drawText('Signature: ______________________________    Capacity: ______________________    Date: ______________', {
        x: 48,
        y,
        size: 9.5,
        font,
        color: rgb(0.15, 0.2, 0.28)
    })

    const bytes = await pdfDoc.save()
    return Buffer.from(bytes)
}

export async function fillAcroFormPdf(
    templateBuffer: Buffer,
    fieldMap: Record<string, string>
): Promise<{ filledCount: number; pdfBuffer: Buffer }> {
    const pdfDoc = await PDFDocument.load(templateBuffer, { ignoreEncryption: true })
    const form = pdfDoc.getForm()
    const fields = form.getFields()
    let filledCount = 0

    for (const field of fields) {
        const name = field.getName()
        const normalized = name.toLowerCase().replace(/[^a-z0-9]/g, '')
        for (const [k, val] of Object.entries(fieldMap)) {
            if (!val) continue
            const normKey = k.toLowerCase().replace(/[^a-z0-9]/g, '')
            if (normalized.includes(normKey) || normKey.includes(normalized)) {
                try {
                    if ('setText' in field && typeof (field as { setText: (s: string) => void }).setText === 'function') {
                        ;(field as { setText: (s: string) => void }).setText(val)
                        filledCount++
                    }
                } catch {
                    // Ignore non-text or read-only AcroForm fields
                }
                break
            }
        }
    }

    const out = await pdfDoc.save()
    return { filledCount, pdfBuffer: Buffer.from(out) }
}

export async function generateTechnicalProposalDocx(params: {
    tenderTitle: string
    referenceNumber: string
    issuingOrganization: string
    companyName: string
    capabilityStatement: string
    sections: Array<{ title: string; content: string }>
    checklistRows: Array<{ item: string; status: string; detail: string }>
}): Promise<Buffer> {
    const children: Array<Paragraph | Table> = [
        new Paragraph({
            text: `TECHNICAL PROPOSAL & COMPLIANCE RESPONSE`,
            heading: HeadingLevel.TITLE
        }),
        new Paragraph({
            children: [new TextRun({ text: `Tender: `, bold: true }), new TextRun(params.tenderTitle)]
        }),
        new Paragraph({
            children: [
                new TextRun({ text: `Reference Number: `, bold: true }),
                new TextRun(params.referenceNumber || 'N/A'),
                new TextRun({ text: `   |   Issuing Organization: `, bold: true }),
                new TextRun(params.issuingOrganization || 'N/A')
            ]
        }),
        new Paragraph({
            children: [
                new TextRun({ text: `Prepared By: `, bold: true }),
                new TextRun(params.companyName || '[Company Name Required]'),
                new TextRun({ text: ` via Autom8 Tender Compliance Suite`, italics: true })
            ]
        }),
        new Paragraph({ text: '' }),
        new Paragraph({
            text: '1. Company Capability Overview',
            heading: HeadingLevel.HEADING_1
        }),
        new Paragraph({
            text: params.capabilityStatement || '[Action Required: Add your verified capability statement in the Company Knowledge Vault.]'
        })
    ]

    params.sections.forEach((sec, idx) => {
        children.push(
            new Paragraph({ text: '' }),
            new Paragraph({
                text: `${idx + 2}. ${sec.title}`,
                heading: HeadingLevel.HEADING_1
            }),
            ...wrapText(sec.content, 110).map((line) => new Paragraph({ text: line }))
        )
    })

    if (params.checklistRows.length > 0) {
        children.push(
            new Paragraph({ text: '' }),
            new Paragraph({
                text: 'Pre-Submission Compliance Checklist',
                heading: HeadingLevel.HEADING_1
            }),
            new Table({
                width: { size: 100, type: WidthType.PERCENTAGE },
                rows: [
                    new TableRow({
                        children: ['Requirement / Check', 'Status', 'Notes'].map(
                            (header) =>
                                new TableCell({
                                    children: [
                                        new Paragraph({
                                            children: [new TextRun({ text: header, bold: true })]
                                        })
                                    ]
                                })
                        )
                    }),
                    ...params.checklistRows.map(
                        (row) =>
                            new TableRow({
                                children: [row.item, row.status, row.detail].map(
                                    (cellText) =>
                                        new TableCell({
                                            children: [new Paragraph({ text: cellText })]
                                        })
                                )
                            })
                    )
                ]
            })
        )
    }

    const doc = new Document({
        creator: 'Autom8 Tender Automation & Compliance',
        title: `${params.referenceNumber || 'Tender'} Technical Proposal`,
        sections: [{ children }]
    })

    return Packer.toBuffer(doc)
}

export async function generateChecklistPdf(params: {
    tenderTitle: string
    referenceNumber: string
    checklist: Array<{ item: string; passed: boolean; severity: string; detail?: string }>
}): Promise<Buffer> {
    const pdfDoc = await PDFDocument.create()
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica)
    const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold)

    let page = pdfDoc.addPage([595.28, 841.89])
    let y = 795

    page.drawText('AUTOM8 PRE-SUBMISSION READINESS CHECKLIST', {
        x: 48,
        y,
        size: 14,
        font: boldFont,
        color: rgb(0.06, 0.09, 0.16)
    })
    y -= 18
    page.drawText(`${params.tenderTitle} (${params.referenceNumber || 'N/A'})`, {
        x: 48,
        y,
        size: 10,
        font,
        color: rgb(0.35, 0.41, 0.48)
    })
    y -= 24

    for (const row of params.checklist) {
        if (y < 70) {
            page = pdfDoc.addPage([595.28, 841.89])
            y = 795
        }
        const prefix = row.passed ? '[PASS]' : row.severity === 'blocker' ? '[BLOCKER]' : '[WARN]'
        const color = row.passed ? rgb(0.09, 0.55, 0.25) : row.severity === 'blocker' ? rgb(0.8, 0.15, 0.15) : rgb(0.75, 0.45, 0.05)

        page.drawText(`${prefix} ${row.item}`, {
            x: 48,
            y,
            size: 10,
            font: boldFont,
            color
        })
        y -= 13
        if (row.detail) {
            for (const line of wrapText(row.detail, 86)) {
                page.drawText(line, {
                    x: 62,
                    y,
                    size: 9,
                    font,
                    color: rgb(0.3, 0.35, 0.42)
                })
                y -= 12
            }
        }
        y -= 6
    }

    return Buffer.from(await pdfDoc.save())
}

export async function mergePdfBuffers(buffers: Buffer[]): Promise<Buffer> {
    const merged = await PDFDocument.create()
    for (const buf of buffers) {
        try {
            const doc = await PDFDocument.load(buf, { ignoreEncryption: true })
            const copied = await merged.copyPages(doc, doc.getPageIndices())
            for (const p of copied) {
                merged.addPage(p)
            }
        } catch (error) {
            console.warn('Skipping non-mergeable PDF attachment:', error)
        }
    }
    return Buffer.from(await merged.save())
}

export async function buildZipArchive(entries: Array<{ name: string; buffer: Buffer }>): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const stream = new PassThrough()
        const chunks: Buffer[] = []
        stream.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
        stream.on('end', () => resolve(Buffer.concat(chunks)))
        stream.on('error', reject)

        const archive = new ZipArchive({ zlib: { level: 9 } })
        archive.on('error', reject)
        archive.pipe(stream)

        for (const entry of entries) {
            archive.append(entry.buffer, { name: entry.name })
        }
        archive.finalize()
    })
}
