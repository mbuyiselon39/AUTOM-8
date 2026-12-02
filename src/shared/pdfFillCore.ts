import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib'

export interface PdfTextChunk {
    str: string
    x: number
    y: number
    w: number
    h: number
}

export interface PdfExtractedPage {
    pageNumber: number
    width: number
    height: number
    items: PdfTextChunk[]
}

export interface MinimalFormField {
    fieldKey: string
    label: string
    value: string | null
    formType?: string
}

export interface MinimalCompanyProfile {
    companyName?: string | null
    tradingName?: string | null
    registrationNumber?: string | null
    physicalAddress?: string | null
    postalAddress?: string | null
    billingAddress?: string | null
    contactPhone?: string | null
    contactEmail?: string | null
    vatNumber?: string | null
    taxPin?: string | null
    csdNumber?: string | null
    bbbeeLevel?: string | null
    cidbGrading?: string | null
    bankingDetails?: {
        bankName?: string
        branchCode?: string
        accountName?: string
        accountNumber?: string
    } | null
    directors?: Array<{ name: string; idNumber?: string; role?: string }> | null
    authorisedSignatories?: Array<{ name: string; title?: string; email?: string }> | null
}

export interface TenderFillContext {
    title?: string | null
    referenceNumber?: string | null
    issuingOrganization?: string | null
}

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

interface SynonymRule {
    id: string
    patterns: string[]
    matchFieldKeys: string[]
    strictOnly?: boolean
    profileGetter?: (p: MinimalCompanyProfile, ctx?: TenderFillContext | null) => string
}

const KEY_SYNONYMS: SynonymRule[] = [
    {
        id: 'registration',
        patterns: ['registration number', 'reg number', 'reg no', 'reg. no', 'cipc', 'company reg'],
        matchFieldKeys: ['sbd1_registration_number', 'registration_number'],
        profileGetter: (p) => p.registrationNumber || ''
    },
    {
        id: 'vat',
        patterns: ['vat registration', 'vat number', 'vat reg', 'vat no'],
        matchFieldKeys: ['sbd1_vat_number', 'vat_number'],
        profileGetter: (p) => p.vatNumber || ''
    },
    {
        id: 'tax_pin',
        patterns: ['tax compliance', 'tax pin', 'tcs pin', 'sars pin', 'tax clearance'],
        matchFieldKeys: ['sbd1_tax_pin', 'tax_pin'],
        profileGetter: (p) => p.taxPin || ''
    },
    {
        id: 'csd',
        patterns: ['csd', 'maaa', 'central supplier'],
        matchFieldKeys: ['sbd1_csd_number', 'csd_number'],
        profileGetter: (p) => p.csdNumber || ''
    },
    {
        id: 'bbbee',
        patterns: ['b-bbee', 'bbbee', 'bee level', 'contributor level', 'b-bbee status'],
        matchFieldKeys: ['sbd61_bbbee_level', 'bbbee_level'],
        profileGetter: (p) => p.bbbeeLevel || ''
    },
    {
        id: 'cidb',
        patterns: ['cidb', 'contractor grading'],
        matchFieldKeys: ['company_cidb', 'cidb_grading'],
        profileGetter: (p) => p.cidbGrading || ''
    },
    {
        id: 'postal',
        patterns: ['postal address', 'billing address', 'p.o. box', 'po box', 'postal'],
        matchFieldKeys: ['sbd1_postal_address', 'postal_address'],
        profileGetter: (p) => p.postalAddress || p.billingAddress || p.physicalAddress || ''
    },
    {
        id: 'physical',
        patterns: ['physical address', 'street address', 'business address', 'registered address', 'domicilium', 'physical'],
        matchFieldKeys: ['sbd1_physical_address', 'physical_address'],
        profileGetter: (p) => p.physicalAddress || ''
    },
    {
        id: 'email',
        patterns: ['e-mail', 'email address', 'email'],
        matchFieldKeys: ['sbd1_contact_email', 'contact_email'],
        profileGetter: (p) => p.contactEmail || ''
    },
    {
        id: 'phone',
        patterns: ['telephone', 'phone number', 'phone', 'mobile', 'cellphone', 'tel no', 'tel:', 'facsimile'],
        matchFieldKeys: ['sbd1_contact_phone', 'contact_phone'],
        profileGetter: (p) => p.contactPhone || ''
    },
    {
        id: 'trading_name',
        patterns: ['trading name', 'trading as', 't/a'],
        matchFieldKeys: ['sbd1_trading_name', 'trading_name'],
        profileGetter: (p) => p.tradingName || p.companyName || ''
    },
    {
        id: 'contractor_name',
        patterns: [
            'contractor name',
            'name of contractor',
            'insert contractor',
            'the contractor is',
            'name of bidder',
            'bidder name',
            'name of tenderer',
            'tenderer name',
            'company name',
            'legal entity',
            'registered name',
            'name of firm',
            'supplier name',
            'service provider name'
        ],
        matchFieldKeys: ['sbd1_legal_name', 'company_name', 'contractor_name'],
        profileGetter: (p) => p.companyName || ''
    },
    {
        id: 'bid_number',
        patterns: ['bid number', 'tender number', 'contract number', 'rfq number', 'rfp number', 'tender ref'],
        matchFieldKeys: ['sbd1_bid_number', 'tender_number'],
        profileGetter: (_p, ctx) => ctx?.referenceNumber || ''
    },
    {
        id: 'total_price',
        patterns: ['total of the prices', 'total bid price', 'firm bid price', 'tender sum', 'contract sum', 'offer amount', 'total price'],
        matchFieldKeys: ['pricing_total_bid_amount', 'total_bid_amount']
    },
    {
        id: 'directors',
        patterns: ['directors', 'members', 'shareholders', 'trustees'],
        matchFieldKeys: ['sbd4_directors_list'],
        profileGetter: (p) => (p.directors || []).map((d) => `${d.name}${d.idNumber ? ` (${d.idNumber})` : ''}`).join('; ')
    },
    {
        id: 'banking',
        patterns: ['banking details', 'bank name', 'account number', 'branch code'],
        matchFieldKeys: ['company_banking'],
        profileGetter: (p) =>
            p.bankingDetails?.bankName
                ? `${p.bankingDetails.bankName} | Acc: ${p.bankingDetails.accountNumber || 'N/A'} | Branch: ${
                      p.bankingDetails.branchCode || 'N/A'
                  }`
                : ''
    },
    {
        id: 'signatory',
        patterns: ['authorised signatory', 'authorized signatory', 'signatory name', 'duly authorised', 'contact person'],
        matchFieldKeys: ['sbd1_signatory_name', 'signatory_name'],
        profileGetter: (p) => p.authorisedSignatories?.[0]?.name || p.directors?.[0]?.name || ''
    },
    {
        id: 'capacity',
        patterns: ['capacity of signatory', 'capacity', 'designation'],
        matchFieldKeys: ['sbd1_signatory_capacity', 'signatory_capacity'],
        strictOnly: true,
        profileGetter: (p) => p.authorisedSignatories?.[0]?.title || p.directors?.[0]?.role || ''
    }
]

function cleanPromptText(raw: string): string {
    return raw
        .replace(/\[DRAFTING\s*NOTE\s*:/gi, ' ')
        .replace(/[[\]<>]/g, ' ')
        .replace(/\b(INSERT|ENTER|SPECIFY|PROVIDE|COMPLETE)\b/gi, ' ')
        .replace(/_{2,}|\.{3,}/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
}

function isContextualContractorMatch(labelLower: string, sectionKind: 'contractor' | 'employer' | 'neutral'): boolean {
    if (sectionKind === 'employer') {
        return /(contractor|bidder|tenderer|supplier)/.test(labelLower)
    }
    return sectionKind === 'contractor'
}

export function resolveFieldValue(
    rawLabel: string,
    fields: MinimalFormField[],
    profile?: MinimalCompanyProfile | null,
    tenderContext?: TenderFillContext | null,
    sectionKind: 'contractor' | 'employer' | 'neutral' = 'neutral'
): {
    value: string
    fieldKey: string
    isManual: boolean
} {
    const cleaned = cleanPromptText(rawLabel)
    const lower = cleaned.toLowerCase()

    // Never stamp bidder company details onto Employer / Client slots
    if (/\b(employer|client|organ of state|municipality)\b/i.test(lower) && !/\b(contractor|bidder|tenderer|supplier)\b/i.test(lower)) {
        return { value: '', fieldKey: 'employer_readonly', isManual: true }
    }

    for (const rule of KEY_SYNONYMS) {
        if (rule.patterns.some((pat) => lower.includes(pat))) {
            const matched = fields.find((f) =>
                rule.matchFieldKeys.some((k) => {
                    const fk = f.fieldKey.toLowerCase()
                    return fk === k || fk.includes(k) || k.includes(fk)
                })
            )
            // Keep email and phone strictly separated even if legacy field exists
            let candidate = (matched?.value || '').trim()
            if (rule.id === 'phone' && candidate.includes('@') && profile?.contactPhone) {
                candidate = profile.contactPhone.trim()
            } else if (rule.id === 'email' && candidate.includes('(') && profile?.contactEmail) {
                candidate = profile.contactEmail.trim()
            }
            if (!candidate && profile && rule.profileGetter) {
                candidate = (rule.profileGetter(profile, tenderContext) || '').trim()
            }
            if (rule.id === 'total_price' && !candidate) {
                return { value: '', fieldKey: matched?.fieldKey || 'pricing_total_bid_amount', isManual: true }
            }
            return {
                value: candidate,
                fieldKey: matched?.fieldKey || rule.matchFieldKeys[0],
                isManual: !candidate
            }
        }
    }

    // Contextual short labels inside Contractor / Bidder / Tenderer blocks (e.g. "Name", "Address")
    const strippedShort = lower.replace(/[:()]+/g, '').trim()
    if (isContextualContractorMatch(lower, sectionKind)) {
        if (strippedShort === 'name' || strippedShort === 'contractor' || strippedShort === 'bidder' || strippedShort === 'tenderer') {
            const val = (profile?.companyName || '').trim()
            return { value: val, fieldKey: 'sbd1_legal_name', isManual: !val }
        }
        if (strippedShort === 'address' || strippedShort === 'street address') {
            const val = (profile?.physicalAddress || '').trim()
            return { value: val, fieldKey: 'sbd1_physical_address', isManual: !val }
        }
    }

    // Direct / token-overlap match against extracted tenderFormFields
    const labelTokens = lower.split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !['the', 'and', 'for', 'with', 'number'].includes(t))
    if (labelTokens.length > 0) {
        let bestField: MinimalFormField | null = null
        let bestScore = 0
        for (const f of fields) {
            const fl = f.label.toLowerCase()
            if (fl.length < 4) continue
            const fieldTokens = fl.split(/[^a-z0-9]+/).filter((t) => t.length >= 3)
            if (fieldTokens.length === 0) continue
            const overlap = labelTokens.filter((t) => fieldTokens.includes(t)).length
            const score = overlap / Math.max(labelTokens.length, fieldTokens.length)
            if (score > bestScore && overlap >= 2) {
                bestScore = score
                bestField = f
            }
        }
        if (bestField && bestScore >= 0.45) {
            const val = (bestField.value || '').trim()
            return { value: val, fieldKey: bestField.fieldKey, isManual: !val }
        }
    }

    return { value: '', fieldKey: 'unmapped', isManual: true }
}

interface JoinedRowSegment {
    chunk: PdfTextChunk
    start: number
    end: number
}

function buildJoinedRow(row: PdfTextChunk[]): { text: string; segments: JoinedRowSegment[] } {
    const segments: JoinedRowSegment[] = []
    let text = ''
    for (let i = 0; i < row.length; i++) {
        const chunk = row[i]
        if (i > 0) {
            text += ' '
        }
        const start = text.length
        text += chunk.str
        const end = text.length
        segments.push({ chunk, start, end })
    }
    return { text, segments }
}

function measureXAtOffset(segments: JoinedRowSegment[], charIdx: number, font: PDFFont, fontSize = 9.5): number {
    for (let i = 0; i < segments.length; i++) {
        const seg = segments[i]
        if (charIdx <= seg.start) {
            return seg.chunk.x
        }
        if (charIdx <= seg.end) {
            const localIdx = charIdx - seg.start
            const prefix = seg.chunk.str.slice(0, localIdx)
            const fullW = font.widthOfTextAtSize(seg.chunk.str, fontSize)
            const prefW = font.widthOfTextAtSize(prefix, fontSize)
            const ratio = fullW > 0 ? prefW / fullW : localIdx / Math.max(1, seg.chunk.str.length)
            return seg.chunk.x + ratio * seg.chunk.w
        }
    }
    const last = segments[segments.length - 1]
    return last ? last.chunk.x + last.chunk.w : 48
}

function wrapToTwoLines(text: string, font: PDFFont, fontSize: number, maxWidth: number): [string] | [string, string] | null {
    if (font.widthOfTextAtSize(text, fontSize) <= maxWidth) return [text]
    const words = text.split(/\s+/).filter(Boolean)
    if (words.length < 2) return null
    let line1 = ''
    let splitIdx = 0
    for (let i = 0; i < words.length; i++) {
        const cand = line1 ? `${line1} ${words[i]}` : words[i]
        if (font.widthOfTextAtSize(cand, fontSize) <= maxWidth) {
            line1 = cand
            splitIdx = i + 1
        } else {
            break
        }
    }
    if (!line1 || splitIdx >= words.length) return null
    const line2 = words.slice(splitIdx).join(' ')
    if (font.widthOfTextAtSize(line2, fontSize) <= maxWidth) {
        return [line1, line2]
    }
    return null
}

const PLACEHOLDER_REGEX =
    /(\[(?:DRAFTING\s*NOTE\s*:|INSERT|ENTER|TO\s*BE\s*(?:COMPLETED|FILLED|INSERTED)|CONTRACTOR|BIDDER|SUPPLIER|TENDERER)[^\]]{2,150}\]|<INSERT[^>]{2,100}>)/gi
const PAREN_BLANK_REGEX = /\(([^()\n]{3,75}:)\s*([_.\-\s]{0,35})\)/g
const BLANK_RUN_REGEX = /(_{4,}|\.{5,})/g

export async function fillPdfFromExtractedPages(params: {
    origBytes: Uint8Array
    pages: PdfExtractedPage[]
    fields: MinimalFormField[]
    profile?: MinimalCompanyProfile | null
    tenderContext?: TenderFillContext | null
}): Promise<PdfOverlayResult> {
    const pdfDoc = await PDFDocument.load(params.origBytes, { ignoreEncryption: true })
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica)
    const pdfPages = pdfDoc.getPages()
    const pageCount = Math.max(params.pages.length, pdfPages.length)

    const hits: PdfOverlayHit[] = []
    const pageDimensions: Record<number, { width: number; height: number }> = {}

    // 1. AcroForm fields first
    const acroFilledNames = new Set<string>()
    try {
        const form = pdfDoc.getForm()
        for (const af of form.getFields()) {
            const name = af.getName()
            const resolved = resolveFieldValue(name, params.fields, params.profile, params.tenderContext, 'contractor')
            if (resolved.value && 'setText' in af && typeof (af as { setText: (s: string) => void }).setText === 'function') {
                ;(af as { setText: (s: string) => void }).setText(resolved.value)
                acroFilledNames.add(name.toLowerCase())
            }
        }
        try {
            form.updateFieldAppearances(font)
        } catch {
            // ignore missing appearance streams
        }
    } catch {
        // non-AcroForm PDF
    }

    // 2. Scan extracted text coordinates page by page
    for (const pageData of params.pages) {
        const pageNum = pageData.pageNumber
        const pdfPage = pdfPages[pageNum - 1]
        const pw = pdfPage ? pdfPage.getWidth() : pageData.width || 595.28
        const ph = pdfPage ? pdfPage.getHeight() : pageData.height || 841.89
        pageDimensions[pageNum] = { width: pw, height: ph }

        // Group chunks by horizontal line (within 4.5pt Y) and sort top-to-bottom
        const rows: PdfTextChunk[][] = []
        for (const item of pageData.items) {
            const existingRow = rows.find((r) => Math.abs(r[0].y - item.y) <= 4.5)
            if (existingRow) existingRow.push(item)
            else rows.push([item])
        }
        rows.sort((a, b) => b[0].y - a[0].y)

        let sectionKind: 'contractor' | 'employer' | 'neutral' = 'neutral'

        for (let rIdx = 0; rIdx < rows.length; rIdx++) {
            const row = rows[rIdx].sort((a, b) => a.x - b.x)
            const { text: fullLine, segments } = buildJoinedRow(row)
            const trimmedLine = fullLine.trim()
            if (trimmedLine.length < 3) continue

            const lineLower = trimmedLine.toLowerCase()
            // Update page section context
            if (/\b(the employer is|employer:|client:|part 1\s*[-–—]\s*data provided by the employer)\b/i.test(lineLower)) {
                sectionKind = 'employer'
            } else if (
                /\b(the contractor is|contractor'?s details|data provided by the contractor|part 2\s*[-–—]|part c1|invitation to bid|sbd\s*1|sbd\s*4|sbd\s*6\.1|name of bidder|tenderer details|supplier details)\b/i.test(
                    lineLower
                )
            ) {
                sectionKind = 'contractor'
            }

            const rowY = row[0].y
            const rowH = Math.max(...row.map((c) => c.h), 10.5)
            const alreadyAcro = Array.from(acroFilledNames).some((an) => lineLower.includes(an.replace(/_/g, ' ')))

            const stampCandidate = (opts: {
                hitSuffix: string
                label: string
                resolved: { value: string; fieldKey: string; isManual: boolean }
                targetX: number
                targetY: number
                availW: number
                maskRect?: { x: number; y: number; w: number; h: number } | null
                appendClosingParen?: boolean
                allowTwoLines?: boolean
            }) => {
                let fontSize = 9.5
                let status: PdfOverlayHit['status'] = 'ok'
                let note = 'Fitted within slot'
                const rawVal = opts.resolved.value.trim()
                const formattedVal = rawVal ? (opts.appendClosingParen ? `${rawVal})` : rawVal) : ''

                if (!formattedVal) {
                    status = 'manual'
                    note = 'Needs manual input or missing Vault datum'
                } else {
                    while (fontSize > 7.5 && font.widthOfTextAtSize(formattedVal, fontSize) > opts.availW) {
                        fontSize -= 0.5
                    }

                    const singleLineFits = font.widthOfTextAtSize(formattedVal, fontSize) <= opts.availW
                    const wrapped =
                        !singleLineFits && opts.allowTwoLines !== false ? wrapToTwoLines(formattedVal, font, fontSize, opts.availW) : null

                    if (pdfPage && !alreadyAcro) {
                        if (opts.maskRect) {
                            pdfPage.drawRectangle({
                                x: Math.max(4, opts.maskRect.x),
                                y: Math.max(4, opts.maskRect.y),
                                width: Math.max(12, Math.min(pw - opts.maskRect.x - 10, opts.maskRect.w)),
                                height: Math.max(12, opts.maskRect.h),
                                color: rgb(1, 1, 1)
                            })
                        }

                        if (singleLineFits) {
                            if (fontSize < 9.5) {
                                status = 'tight'
                                note = `Auto-shrunk to ${fontSize}pt to fit cleanly`
                            }
                            pdfPage.drawText(formattedVal, {
                                x: opts.targetX,
                                y: opts.targetY,
                                size: fontSize,
                                font,
                                color: rgb(0.05, 0.14, 0.25)
                            })
                        } else if (wrapped && wrapped.length === 2) {
                            status = 'tight'
                            note = `Wrapped across 2 lines at ${fontSize}pt`
                            pdfPage.drawText(wrapped[0], {
                                x: opts.targetX,
                                y: opts.targetY + 4,
                                size: fontSize,
                                font,
                                color: rgb(0.05, 0.14, 0.25)
                            })
                            pdfPage.drawText(wrapped[1], {
                                x: opts.targetX,
                                y: opts.targetY - (fontSize + 1),
                                size: fontSize,
                                font,
                                color: rgb(0.05, 0.14, 0.25)
                            })
                        } else {
                            let trimmed = formattedVal
                            status = 'over'
                            note = `Trimmed to fit ${Math.round(opts.availW)}pt width`
                            while (trimmed.length > 4 && font.widthOfTextAtSize(`${trimmed}...`, fontSize) > opts.availW) {
                                trimmed = trimmed.slice(0, -1)
                            }
                            pdfPage.drawText(`${trimmed}...`, {
                                x: opts.targetX,
                                y: opts.targetY,
                                size: fontSize,
                                font,
                                color: rgb(0.05, 0.14, 0.25)
                            })
                        }
                    } else if (!singleLineFits) {
                        status = wrapped ? 'tight' : 'over'
                        note = wrapped ? `Wrapped across 2 lines at ${fontSize}pt` : `Exceeds ${Math.round(opts.availW)}pt slot width`
                    } else if (fontSize < 9.5) {
                        status = 'tight'
                        note = `Auto-shrunk to ${fontSize}pt`
                    }
                }

                const xPct = Math.max(0, Math.min(95, (opts.targetX / pw) * 100))
                const hPt = 15
                const yTopPt = ph - (opts.targetY + 11)
                const yPct = Math.max(0, Math.min(96, (yTopPt / ph) * 100))
                const wPct = Math.max(8, Math.min(98 - xPct, (opts.availW / pw) * 100))
                const hPct = Math.max(1.8, (hPt / ph) * 100)

                hits.push({
                    id: `hit-${pageNum}-${rIdx}-${opts.hitSuffix}`,
                    pageNumber: pageNum,
                    fieldLabel: cleanPromptText(opts.label).replace(/:\s*$/, '').slice(0, 72) || opts.label.slice(0, 72),
                    fieldKey: opts.resolved.fieldKey,
                    value: rawVal,
                    status,
                    fontSize,
                    xPct,
                    yPct,
                    wPct,
                    hPct,
                    note
                })
            }

            let rowHandled = false

            // Detector 1: Bracket / Angle Placeholders e.g. [DRAFTING NOTE: INSERT CONTRACTOR NAME]
            const phMatches = Array.from(fullLine.matchAll(PLACEHOLDER_REGEX))
            if (phMatches.length > 0) {
                phMatches.forEach((m, mIdx) => {
                    const mStart = m.index ?? 0
                    const mEnd = mStart + m[0].length
                    const xStart = measureXAtOffset(segments, mStart, font)
                    const xEnd = measureXAtOffset(segments, mEnd, font)
                    const resolved = resolveFieldValue(m[0], params.fields, params.profile, params.tenderContext, 'contractor')
                    const maskW = Math.max(24, xEnd - xStart + 4)
                    const availW = Math.max(110, Math.min(pw - xStart - 32, Math.max(maskW, 210)))

                    stampCandidate({
                        hitSuffix: `ph-${mIdx}`,
                        label: m[0],
                        resolved,
                        targetX: xStart + 1,
                        targetY: rowY + 1,
                        availW,
                        maskRect: resolved.value
                            ? {
                                  x: xStart - 1,
                                  y: rowY - 2.5,
                                  w: Math.max(maskW, Math.min(availW, font.widthOfTextAtSize(resolved.value, 9.5) + 6)),
                                  h: rowH + 4
                              }
                            : null
                    })
                })
                rowHandled = true
            }

            // Detector 2: Parenthesized Blank Prompts e.g. (Registration Number: )
            if (!rowHandled) {
                const parenMatches = Array.from(fullLine.matchAll(PAREN_BLANK_REGEX))
                if (parenMatches.length > 0) {
                    parenMatches.forEach((m, mIdx) => {
                        const mStart = m.index ?? 0
                        const mEnd = mStart + m[0].length
                        const labelText = m[1] || m[0]
                        const colonOffset = mStart + 1 + labelText.length
                        const xAfterColon = measureXAtOffset(segments, colonOffset, font)
                        const xCloseParen = measureXAtOffset(segments, mEnd - 1, font)
                        const resolved = resolveFieldValue(labelText, params.fields, params.profile, params.tenderContext, sectionKind)
                        const targetX = xAfterColon + 4
                        const valW = resolved.value ? font.widthOfTextAtSize(`${resolved.value})`, 9.5) : 90
                        const innerGap = Math.max(0, xCloseParen - targetX)
                        const availW = Math.max(110, Math.min(pw - targetX - 30, Math.max(innerGap, 180)))
                        const maskW = Math.max(innerGap + 12, Math.min(availW + 8, valW + 10))

                        stampCandidate({
                            hitSuffix: `paren-${mIdx}`,
                            label: labelText,
                            resolved,
                            targetX,
                            targetY: rowY + 1,
                            availW,
                            appendClosingParen: true,
                            allowTwoLines: false,
                            maskRect: resolved.value ? { x: xAfterColon + 1, y: rowY - 2.5, w: maskW, h: rowH + 4 } : null
                        })
                    })
                    rowHandled = true
                }
            }

            // Detector 3: Inline Underline / Dotted Blank Runs e.g. Name: _______________
            if (!rowHandled) {
                const blankMatches = Array.from(fullLine.matchAll(BLANK_RUN_REGEX))
                if (blankMatches.length > 0) {
                    const firstStart = blankMatches[0].index ?? 0
                    const lastMatch = blankMatches[blankMatches.length - 1]
                    const lastEnd = (lastMatch.index ?? 0) + lastMatch[0].length
                    const trailingText = fullLine.slice(lastEnd).trim()
                    const isPureBlankRow = fullLine.replace(/[_\s.]/g, '').length === 0

                    if (!isPureBlankRow) {
                        const labelPart =
                            fullLine.slice(0, firstStart).trim() ||
                            rows[rIdx - 1]
                                ?.map((c) => c.str)
                                .join(' ')
                                .trim() ||
                            fullLine
                        const resolved = resolveFieldValue(labelPart, params.fields, params.profile, params.tenderContext, sectionKind)

                        // Skip Table of Contents dot-leaders unless explicitly mapped
                        const looksLikeToc =
                            /\.{5,}/.test(lastMatch[0]) && (/^(\d+|\[•\]|page)/i.test(trailingText) || resolved.fieldKey === 'unmapped')
                        if (!looksLikeToc) {
                            const xStart = measureXAtOffset(segments, firstStart, font)
                            const xEnd = measureXAtOffset(segments, lastEnd, font)
                            const availW = Math.max(95, Math.min(pw - xStart - 32, Math.max(xEnd - xStart, 170)))
                            const maskDots = /\.{5,}/.test(blankMatches[0][0])

                            stampCandidate({
                                hitSuffix: 'blank',
                                label: labelPart,
                                resolved,
                                targetX: xStart + 2,
                                targetY: rowY + 2,
                                availW,
                                maskRect:
                                    maskDots && resolved.value
                                        ? { x: xStart, y: rowY - 1, w: Math.max(30, xEnd - xStart), h: rowH + 2 }
                                        : null
                            })
                            rowHandled = true
                        }
                    }
                }
            }

            // Detector 4: Trailing Colon or Two-Column Table Label Rows
            if (!rowHandled && trimmedLine.length <= 80) {
                const endsWithColon = /:\s*$/.test(trimmedLine)
                const nextRow = rows[rIdx + 1]?.sort((a, b) => a.x - b.x)
                const nextIsBlankLine = Boolean(
                    nextRow &&
                        /^[_.\s]{5,}$/.test(
                            nextRow
                                .map((c) => c.str)
                                .join('')
                                .trim()
                        )
                )
                const lastChunk = row[row.length - 1]
                const lastChunkRight = lastChunk.x + lastChunk.w

                if (endsWithColon || nextIsBlankLine) {
                    const resolved = resolveFieldValue(trimmedLine, params.fields, params.profile, params.tenderContext, sectionKind)
                    if (resolved.fieldKey !== 'unmapped' || nextIsBlankLine) {
                        const targetX = nextIsBlankLine && nextRow ? nextRow[0].x + 2 : Math.min(pw - 180, lastChunkRight + 8)
                        const targetY = nextIsBlankLine && nextRow ? nextRow[0].y + 2 : rowY + 1
                        const availW =
                            nextIsBlankLine && nextRow
                                ? Math.max(
                                      140,
                                      Math.min(pw - targetX - 34, nextRow[nextRow.length - 1].x + nextRow[nextRow.length - 1].w - targetX)
                                  )
                                : Math.max(100, pw - targetX - 34)

                        stampCandidate({
                            hitSuffix: 'colon',
                            label: trimmedLine,
                            resolved,
                            targetX,
                            targetY,
                            availW
                        })
                        rowHandled = true
                    }
                } else if (
                    lastChunkRight < pw * 0.56 &&
                    trimmedLine.length >= 4 &&
                    trimmedLine.length <= 58 &&
                    !/^(the\s+(?:contractor|employer|bidder|tenderer)\s+is|part\s+\d|section\s+\d)/i.test(trimmedLine)
                ) {
                    // Two-column Contract Data / Returnable table label with empty right cell
                    const resolved = resolveFieldValue(trimmedLine, params.fields, params.profile, params.tenderContext, sectionKind)
                    if (resolved.fieldKey !== 'unmapped' && resolved.fieldKey !== 'employer_readonly' && resolved.value) {
                        const targetX = Math.max(pw * 0.48, lastChunkRight + 14)
                        const availW = Math.max(110, pw - targetX - 32)
                        stampCandidate({
                            hitSuffix: 'table',
                            label: trimmedLine,
                            resolved,
                            targetX,
                            targetY: rowY + 1,
                            availW
                        })
                    }
                }
            }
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
