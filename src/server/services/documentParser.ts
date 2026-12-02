import mammoth from 'mammoth'
import { PDFDocument } from 'pdf-lib'
import { PDFParse } from 'pdf-parse'
import type { ParsedDocumentElements } from '../../db/schema.ts'
import { ocrDocumentWithGemini } from '../lib/gemini.ts'

export interface ParsedDocumentOutput {
    pageCount: number
    extractedText: string
    extractionConfidence: number
    requiresManualReview: boolean
    reviewNotes: string
    parsedElements: ParsedDocumentElements
}

function extractHeadingsFromText(text: string): string[] {
    const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
    const headings: string[] = []
    for (const line of lines) {
        if (line.length >= 4 && line.length <= 95) {
            const isNumbered = /^(\d+(\.\d+)*\.?\s+|PART\s+[A-Z0-9]+|SECTION\s+[A-Z0-9]+|SBD\s+\d+(\.\d+)?)/i.test(line)
            const isAllUpper = line === line.toUpperCase() && /[A-Z]{3,}/.test(line)
            if (isNumbered || isAllUpper) {
                headings.push(line)
            }
        }
    }
    return headings.slice(0, 25)
}

function extractCheckboxesFromText(text: string): Array<{ label: string; checked: boolean }> {
    const checkboxes: Array<{ label: string; checked: boolean }> = []
    const lines = text.split(/\r?\n/)
    for (const line of lines) {
        const checkedMatch = line.match(/(?:\[x\]|☑|✓|✔)\s*(.+)/i)
        if (checkedMatch && checkedMatch[1]?.trim()) {
            checkboxes.push({ label: checkedMatch[1].trim().slice(0, 120), checked: true })
            continue
        }
        const uncheckedMatch = line.match(/(?:\[\s?\]|☐|□)\s*(.+)/)
        if (uncheckedMatch && uncheckedMatch[1]?.trim()) {
            checkboxes.push({ label: uncheckedMatch[1].trim().slice(0, 120), checked: false })
        }
    }
    return checkboxes.slice(0, 40)
}

function extractInlineTables(text: string): Array<{ rows: string[][] }> {
    const lines = text.split(/\r?\n/)
    const rows: string[][] = []
    for (const line of lines) {
        if (line.includes('|') || /\t/.test(line) || /\s{3,}/.test(line.trim())) {
            const cells = line
                .split(/\||\t|\s{3,}/)
                .map((c) => c.trim())
                .filter(Boolean)
            if (cells.length >= 2) {
                rows.push(cells)
            }
        }
    }
    return rows.length >= 2 ? [{ rows: rows.slice(0, 40) }] : []
}

export async function parseUploadedDocument(params: { buffer: Buffer; fileName: string; mimeType: string }): Promise<ParsedDocumentOutput> {
    const lowerName = params.fileName.toLowerCase()
    const isPdf = params.mimeType === 'application/pdf' || lowerName.endsWith('.pdf')
    const isDocx =
        params.mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' || lowerName.endsWith('.docx')
    const isImage = params.mimeType.startsWith('image/')

    if (isPdf) {
        let acroFormFields: Array<{ name: string; type: string; value?: string }> = []
        try {
            const pdfDoc = await PDFDocument.load(params.buffer, { ignoreEncryption: true })
            const form = pdfDoc.getForm()
            acroFormFields = form.getFields().map((f) => ({
                name: f.getName(),
                type: f.constructor.name
            }))
        } catch {
            acroFormFields = []
        }

        const parser = new PDFParse({ data: new Uint8Array(params.buffer) })
        try {
            const textResult = await parser.getText()
            let tableResult: { pages?: Array<{ num: number; tables: string[][][] }> } | null = null
            try {
                tableResult = (await parser.getTable()) as unknown as {
                    pages?: Array<{ num: number; tables: string[][][] }>
                }
            } catch {
                tableResult = null
            }

            const totalPages = textResult.total || textResult.pages?.length || 1
            const totalChars = (textResult.text || '').replace(/\s+/g, '').length
            const avgCharsPerPage = totalChars / Math.max(1, totalPages)

            // Detect scanned PDF (very little selectable text) and run Gemini OCR
            if (avgCharsPerPage < 45) {
                const ocr = await ocrDocumentWithGemini({
                    buffer: params.buffer,
                    mimeType: 'application/pdf',
                    fileName: params.fileName
                })
                const ocrPages = (ocr.pages || []).map((p, idx) => ({
                    pageNumber: p.pageNumber || idx + 1,
                    text: p.text || '',
                    headings: p.headings || [],
                    tables: p.tables || [],
                    checkboxes: p.checkboxes || [],
                    requiresManualReview: (p.text || '').trim().length < 30
                }))
                const concatenated = ocrPages.map((p) => `===== PAGE ${p.pageNumber} =====\n${p.text}`).join('\n\n')
                return {
                    pageCount: Math.max(totalPages, ocrPages.length || 1),
                    extractedText: concatenated,
                    extractionConfidence: ocrPages.length > 0 ? 0.78 : 0.45,
                    requiresManualReview: true,
                    reviewNotes: 'Scanned PDF detected — processed via multimodal OCR. Verify numeric schedules and signatures.',
                    parsedElements: {
                        pages: ocrPages,
                        acroFormFields,
                        usedOcr: true
                    }
                }
            }

            const pages = (textResult.pages || []).map((p) => {
                const pageTables =
                    tableResult?.pages?.find((tp) => tp.num === p.num)?.tables?.map((rows) => ({ rows })) ||
                    extractInlineTables(p.text || '')
                const cleanText = (p.text || '').trim()
                return {
                    pageNumber: p.num,
                    text: cleanText,
                    headings: extractHeadingsFromText(cleanText),
                    tables: pageTables,
                    checkboxes: extractCheckboxesFromText(cleanText),
                    requiresManualReview: cleanText.length < 30
                }
            })

            const concatenated = pages.map((p) => `===== PAGE ${p.pageNumber} =====\n${p.text}`).join('\n\n')
            const lowPages = pages.filter((p) => p.requiresManualReview).map((p) => p.pageNumber)

            return {
                pageCount: totalPages,
                extractedText: concatenated,
                extractionConfidence: lowPages.length > 0 ? 0.84 : 0.94,
                requiresManualReview: lowPages.length > 0,
                reviewNotes:
                    lowPages.length > 0
                        ? `Pages ${lowPages.join(', ')} contain sparse selectable text or embedded graphics.`
                        : 'Layout, headings, and tables extracted cleanly.',
                parsedElements: {
                    pages,
                    acroFormFields,
                    usedOcr: false
                }
            }
        } finally {
            await parser.destroy()
        }
    }

    if (isDocx) {
        const rawResult = await mammoth.extractRawText({ buffer: params.buffer })
        const htmlResult = await mammoth.convertToHtml({ buffer: params.buffer })
        const text = (rawResult.value || '').trim()

        // Split long DOCX into logical ~2800-char sections as virtual pages for split-screen review
        const chunkSize = 2800
        const pages: ParsedDocumentElements['pages'] = []
        for (let i = 0; i < Math.max(1, text.length); i += chunkSize) {
            const slice = text.slice(i, i + chunkSize)
            pages.push({
                pageNumber: pages.length + 1,
                text: slice,
                headings: extractHeadingsFromText(slice),
                tables: extractInlineTables(slice),
                checkboxes: extractCheckboxesFromText(slice),
                requiresManualReview: false
            })
        }

        const hasHtmlTables = /<table[\s>]/i.test(htmlResult.value || '')
        return {
            pageCount: pages.length,
            extractedText: pages.map((p) => `===== PAGE ${p.pageNumber} =====\n${p.text}`).join('\n\n'),
            extractionConfidence: text.length > 40 ? 0.92 : 0.6,
            requiresManualReview: text.length <= 40,
            reviewNotes: hasHtmlTables ? 'DOCX structure and table blocks extracted.' : 'DOCX document parsed cleanly.',
            parsedElements: {
                pages,
                acroFormFields: [],
                usedOcr: false
            }
        }
    }

    if (isImage) {
        const ocr = await ocrDocumentWithGemini({
            buffer: params.buffer,
            mimeType: params.mimeType,
            fileName: params.fileName
        })
        const ocrPages = (ocr.pages || []).map((p, idx) => ({
            pageNumber: p.pageNumber || idx + 1,
            text: p.text || '',
            headings: p.headings || [],
            tables: p.tables || [],
            checkboxes: p.checkboxes || [],
            requiresManualReview: true
        }))
        return {
            pageCount: ocrPages.length || 1,
            extractedText: ocrPages.map((p) => `===== PAGE ${p.pageNumber} =====\n${p.text}`).join('\n\n'),
            extractionConfidence: 0.76,
            requiresManualReview: true,
            reviewNotes: 'Image scan extracted via OCR — verify figures before export.',
            parsedElements: {
                pages: ocrPages,
                acroFormFields: [],
                usedOcr: true
            }
        }
    }

    // Fallback for plain text / markdown / CSV
    const plain = params.buffer.toString('utf-8').trim()
    const page = {
        pageNumber: 1,
        text: plain,
        headings: extractHeadingsFromText(plain),
        tables: extractInlineTables(plain),
        checkboxes: extractCheckboxesFromText(plain),
        requiresManualReview: plain.length < 20
    }
    return {
        pageCount: 1,
        extractedText: `===== PAGE 1 =====\n${plain}`,
        extractionConfidence: plain.length >= 20 ? 0.95 : 0.5,
        requiresManualReview: plain.length < 20,
        reviewNotes: 'Plain text document extracted.',
        parsedElements: {
            pages: [page],
            acroFormFields: [],
            usedOcr: false
        }
    }
}
