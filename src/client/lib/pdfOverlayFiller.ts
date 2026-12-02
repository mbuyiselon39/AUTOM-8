import * as pdfjsLib from 'pdfjs-dist'
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import {
    fillPdfFromExtractedPages,
    type PdfExtractedPage,
    type PdfOverlayHit,
    type PdfOverlayResult,
    type PdfTextChunk,
    type TenderFillContext
} from '../../shared/pdfFillCore'
import type { CompanyProfile, FormFieldRecord } from '../types'

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

export type { PdfOverlayHit, PdfOverlayResult, TenderFillContext }

export async function fillPdfCoordinatesAndInspect(
    origBytes: Uint8Array,
    fields: FormFieldRecord[],
    profile?: CompanyProfile | null,
    tenderContext?: TenderFillContext | null
): Promise<PdfOverlayResult> {
    const loadingTask = pdfjsLib.getDocument({ data: origBytes.slice() })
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
            origBytes,
            pages,
            fields,
            profile,
            tenderContext
        })
    } finally {
        await loadingTask.destroy().catch(() => {})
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
    try {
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
    } finally {
        await task.destroy().catch(() => {})
    }
}
