import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'
import type { CompanyProfile, FormFieldRecord } from '../types'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

export interface PdfOverlayHit {
    id: string
    pageNumber: number
    fieldLabel: string
    fieldKey: string
    value: string
    status: 'ok' | 'tight' | 'over' | 'manual'
    fontSize: number
    xPct: number
    yPct: number
    wPct: number
    hPct: number
    note: string
}

export interface PdfOverlayResult {
    filledBytes: Uint8Array
    pageCount: number
    pageDimensions: Record<number, { width: number; height: number }>
    hits: PdfOverlayHit[]
}

const KEY_SYNONYMS: Array<{ patterns: string[]; matchFieldKeys: string[]; profileGetter?: (p: CompanyProfile) => string }> = [
    {
        patterns: ['name of bidder', 'company name', 'legal entity', 'bidder name', 'registered name'],
        matchFieldKeys: ['sbd1_legal_name', 'company_name'],
        profileGetter: (p) => p.companyName || ''
    },
    {
        patterns: ['registration number', 'cipc', 'reg no'],
        matchFieldKeys: ['sbd1_registration_number', 'registration_number'],
        profileGetter: (p) => p.registrationNumber || ''
    },
    {
        patterns: ['physical', 'street address', 'business address'],
        matchFieldKeys: ['sbd1_physical_address', 'physical_address'],
        profileGetter: (p) => p.physicalAddress || ''
    },
    {
        patterns: ['postal', 'billing address'],
        matchFieldKeys: ['postal_address'],
        profileGetter: (p) => p.postalAddress || p.billingAddress || ''
    },
    {
        patterns: ['telephone', 'phone', 'mobile', 'tel no'],
        matchFieldKeys: ['sbd1_contact_email', 'contact_phone'],
        profileGetter: (p) => p.contactPhone || ''
    },
    {
        patterns: ['e-mail', 'email'],
        matchFieldKeys: ['sbd1_contact_email', 'contact_email'],
        profileGetter: (p) => p.contactEmail || ''
    },
    {
        patterns: ['vat registration', 'vat number'],
        matchFieldKeys: ['sbd1_vat_number', 'vat_number'],
        profileGetter: (p) => p.vatNumber || ''
    },
    {
        patterns: ['tax compliance', 'tax pin', 'sars'],
        matchFieldKeys: ['sbd1_tax_pin', 'tax_pin'],
        profileGetter: (p) => p.taxPin || ''
    },
    {
        patterns: ['csd', 'maaa', 'central supplier'],
        matchFieldKeys: ['sbd1_csd_number', 'csd_number'],
        profileGetter: (p) => p.csdNumber || ''
    },
    {
        patterns: ['b-bbee', 'bbbee', 'contributor level'],
        matchFieldKeys: ['sbd61_bbbee_level', 'bbbee_level'],
        profileGetter: (p) => p.bbbeeLevel || ''
    },
    {
        patterns: ['directors', 'members', 'shareholders'],
        matchFieldKeys: ['sbd4_directors_list'],
        profileGetter: (p) => (p.directors || []).map((d) => `${d.name}${d.idNumber ? ` (${d.idNumber})` : ''}`).join('; ')
    },
    {
        patterns: ['total bid price', 'firm bid price'],
        matchFieldKeys: ['pricing_total_bid_amount']
    },
    {
        patterns: ['signatory', 'authorised signatory'],
        matchFieldKeys: ['signatory_name'],
        profileGetter: (p) => p.authorisedSignatories?.[0]?.name || p.directors?.[0]?.name || ''
    }
]

function resolveFieldValue(
    label: string,
    fields: FormFieldRecord[],
    profile?: CompanyProfile | null
): {
    value: string
    fieldKey: string
    isManual: boolean
} {
    const lower = label.toLowerCase()
    for (const rule of KEY_SYNONYMS) {
        if (rule.patterns.some((pat) => lower.includes(pat))) {
            const matched = fields.find((f) =>
                rule.matchFieldKeys.some((k) => f.fieldKey.toLowerCase().includes(k) || k.includes(f.fieldKey.toLowerCase()))
            )
            const candidate = (matched?.value || (profile && rule.profileGetter ? rule.profileGetter(profile) : '') || '').trim()
            if (matched?.fieldKey === 'pricing_total_bid_amount' && !candidate) {
                return { value: '', fieldKey: matched.fieldKey, isManual: true }
            }
            return {
                value: candidate,
                fieldKey: matched?.fieldKey || rule.matchFieldKeys[0],
                isManual: !candidate
            }
        }
    }

    // Fallback direct match against formFields label
    const direct = fields.find((f) => {
        const fl = f.label.toLowerCase()
        return fl.length > 5 && (lower.includes(fl.slice(0, 14)) || fl.includes(lower.replace(/[:_.\s]+$/g, '').slice(0, 14)))
    })
    if (direct) {
        const val = (direct.value || '').trim()
        return { value: val, fieldKey: direct.fieldKey, isManual: !val }
    }

    return { value: '', fieldKey: 'unmapped', isManual: true }
}

export async function fillPdfCoordinatesAndInspect(
    origBytes: Uint8Array,
    fields: FormFieldRecord[],
    profile?: CompanyProfile | null
): Promise<PdfOverlayResult> {
    const pdfDoc = await PDFDocument.load(origBytes, { ignoreEncryption: true })
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica)
    const pdfPages = pdfDoc.getPages()

    const loadingTask = pdfjsLib.getDocument({ data: origBytes.slice() })
    const pdfjsDoc = await loadingTask.promise
    const pageCount = pdfjsDoc.numPages

    const hits: PdfOverlayHit[] = []
    const pageDimensions: Record<number, { width: number; height: number }> = {}

    // 1. AcroForm fields first (if template contains interactive PDF form fields)
    const acroFilledNames = new Set<string>()
    try {
        const form = pdfDoc.getForm()
        for (const af of form.getFields()) {
            const name = af.getName()
            const resolved = resolveFieldValue(name, fields, profile)
            if (resolved.value && 'setText' in af && typeof (af as { setText: (s: string) => void }).setText === 'function') {
                ;(af as { setText: (s: string) => void }).setText(resolved.value)
                acroFilledNames.add(name.toLowerCase())
            }
        }
        try {
            form.updateFieldAppearances(font)
        } catch {
            // some PDFs lack appearance streams
        }
    } catch {
        // non-AcroForm PDF
    }

    // 2. Scan each page for underline/dotted blanks & trailing colons using pdf.js coordinates
    for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
        const jsPage = await pdfjsDoc.getPage(pageNum)
        const viewport = jsPage.getViewport({ scale: 1 })
        const pdfPage = pdfPages[pageNum - 1]
        const pw = pdfPage ? pdfPage.getWidth() : viewport.width
        const ph = pdfPage ? pdfPage.getHeight() : viewport.height
        pageDimensions[pageNum] = { width: pw, height: ph }

        const textContent = await jsPage.getTextContent()
        interface TextChunk {
            str: string
            x: number
            y: number
            w: number
            h: number
        }
        const items: TextChunk[] = []
        for (const raw of textContent.items) {
            if (!('str' in raw) || !raw.str.trim()) continue
            const tx = raw.transform
            items.push({
                str: raw.str,
                x: tx[4],
                y: tx[5],
                w: Math.max(10, raw.width || raw.str.length * 5),
                h: Math.max(10, raw.height || 11)
            })
        }

        // Group chunks by horizontal line (within 4pt Y)
        const rows: TextChunk[][] = []
        for (const item of items) {
            const existingRow = rows.find((r) => Math.abs(r[0].y - item.y) <= 4.5)
            if (existingRow) existingRow.push(item)
            else rows.push([item])
        }

        for (let rIdx = 0; rIdx < rows.length; rIdx++) {
            const row = rows[rIdx].sort((a, b) => a.x - b.x)
            const fullLine = row
                .map((c) => c.str)
                .join(' ')
                .trim()

            // Skip instructions / headers
            if (fullLine.length < 6) continue

            const hasBlankRun = /_{4,}|\.{5,}/.test(fullLine)
            const nextRow = rows[rIdx + 1]?.sort((a, b) => a.x - b.x)
            const nextIsBlankLine =
                nextRow &&
                /^_{5,}$/.test(
                    nextRow
                        .map((c) => c.str)
                        .join('')
                        .trim()
                )
            const endsWithColon = /:\s*$/.test(fullLine)

            if (!hasBlankRun && !nextIsBlankLine && !endsWithColon) continue

            const resolved = resolveFieldValue(fullLine, fields, profile)
            if (resolved.fieldKey === 'unmapped' && !hasBlankRun && !nextIsBlankLine) continue

            // Compute target slot box in PDF bottom-left coordinates
            let targetX = row[row.length - 1].x
            let targetY = row[0].y
            let availW = 220

            const blankChunk = row.find((c) => /_{4,}|\.{5,}/.test(c.str))
            if (blankChunk) {
                targetX = blankChunk.x + 2
                targetY = blankChunk.y + 2
                availW = Math.max(90, Math.min(pw - targetX - 36, blankChunk.w))
            } else if (nextIsBlankLine && nextRow) {
                targetX = nextRow[0].x + 2
                targetY = nextRow[0].y + 2
                availW = Math.max(140, Math.min(pw - targetX - 36, nextRow[nextRow.length - 1].x + nextRow[nextRow.length - 1].w - targetX))
            } else {
                targetX = Math.min(pw - 180, row[row.length - 1].x + row[row.length - 1].w + 8)
                targetY = row[0].y
                availW = Math.max(100, pw - targetX - 36)
            }

            let fontSize = 9.5
            let status: PdfOverlayHit['status'] = 'ok'
            let note = 'Fitted within slot'
            let drawText = resolved.value

            if (!drawText) {
                status = 'manual'
                note = 'Needs manual input or missing Vault datum'
            } else {
                // Shrink font from 9.5 -> 7pt if text exceeds available width
                while (fontSize > 7 && font.widthOfTextAtSize(drawText, fontSize) > availW) {
                    fontSize -= 0.5
                }
                const textWidth = font.widthOfTextAtSize(drawText, fontSize)
                if (textWidth > availW) {
                    status = 'over'
                    note = `Trimmed to fit ${Math.round(availW)}pt width`
                    while (drawText.length > 4 && font.widthOfTextAtSize(`${drawText}...`, fontSize) > availW) {
                        drawText = drawText.slice(0, -1)
                    }
                    drawText = `${drawText}...`
                } else if (fontSize < 9.5) {
                    status = 'tight'
                    note = `Auto-shrunk to ${fontSize}pt to fit cleanly`
                }

                // Only stamp visually if not already stamped by an identical AcroForm widget
                const alreadyAcro = Array.from(acroFilledNames).some((an) => fullLine.toLowerCase().includes(an.replace(/_/g, ' ')))
                if (pdfPage && !alreadyAcro) {
                    pdfPage.drawText(drawText, {
                        x: targetX,
                        y: targetY + 1,
                        size: fontSize,
                        font,
                        color: rgb(0.05, 0.14, 0.25)
                    })
                }
            }

            // Convert bottom-left PDF coordinates to top-left CSS percentages for canvas bounding boxes
            const xPct = Math.max(0, Math.min(95, (targetX / pw) * 100))
            const hPt = 16
            const yTopPt = ph - (targetY + 12)
            const yPct = Math.max(0, Math.min(96, (yTopPt / ph) * 100))
            const wPct = Math.max(8, Math.min(98 - xPct, (availW / pw) * 100))
            const hPct = Math.max(1.8, (hPt / ph) * 100)

            hits.push({
                id: `hit-${pageNum}-${rIdx}`,
                pageNumber: pageNum,
                fieldLabel: fullLine
                    .replace(/_{3,}|\.{4,}/g, '')
                    .replace(/:\s*$/, '')
                    .trim()
                    .slice(0, 72),
                fieldKey: resolved.fieldKey,
                value: resolved.value,
                status,
                fontSize,
                xPct,
                yPct,
                wPct,
                hPct,
                note
            })
        }
    }

    const filledBytes = await pdfDoc.save()
    return {
        filledBytes: new Uint8Array(filledBytes),
        pageCount,
        pageDimensions,
        hits
    }
}

export async function renderPdfPageToCanvas(
    bytes: Uint8Array,
    pageNumber: number,
    canvas: HTMLCanvasElement,
    scale = 1.25
): Promise<{ width: number; height: number }> {
    const task = pdfjsLib.getDocument({ data: bytes.slice() })
    const doc = await task.promise
    const clampedPage = Math.max(1, Math.min(doc.numPages, pageNumber))
    const page = await doc.getPage(clampedPage)
    const viewport = page.getViewport({ scale })

    canvas.width = Math.floor(viewport.width)
    canvas.height = Math.floor(viewport.height)
    const ctx = canvas.getContext('2d')
    if (!ctx) return { width: canvas.width, height: canvas.height }

    ctx.clearRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvasContext: ctx, viewport, canvas }).promise
    return { width: canvas.width, height: canvas.height }
}
