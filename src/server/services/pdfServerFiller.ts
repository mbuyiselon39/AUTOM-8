import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs'
import {
    fillPdfFromExtractedPages,
    type MinimalCompanyProfile,
    type MinimalFormField,
    type PdfExtractedPage,
    type PdfOverlayResult,
    type PdfTextChunk,
    type TenderFillContext
} from '../../shared/pdfFillCore.ts'

export async function fillPdfBufferOnServer(params: {
    pdfBuffer: Buffer
    fields: MinimalFormField[]
    profile?: MinimalCompanyProfile | null
    tenderContext?: TenderFillContext | null
}): Promise<PdfOverlayResult> {
    const data = new Uint8Array(params.pdfBuffer)
    const loadingTask = pdfjsLib.getDocument({
        data: data.slice(),
        verbosity: 0,
        useWorkerFetch: false
    })
    const pdfjsDoc = await loadingTask.promise

    try {
        const pageCount = pdfjsDoc.numPages
        const pages: PdfExtractedPage[] = []

        for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
            const jsPage = await pdfjsDoc.getPage(pageNum)
            const viewport = jsPage.getViewport({ scale: 1 })
            const textContent = await jsPage.getTextContent()
            const items: PdfTextChunk[] = []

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

            pages.push({
                pageNumber: pageNum,
                width: viewport.width,
                height: viewport.height,
                items
            })
        }

        return fillPdfFromExtractedPages({
            origBytes: data,
            pages,
            fields: params.fields,
            profile: params.profile,
            tenderContext: params.tenderContext
        })
    } finally {
        await loadingTask.destroy().catch(() => {})
    }
}
