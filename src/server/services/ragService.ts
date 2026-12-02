import { and, cosineDistance, desc, eq, isNull, sql } from 'drizzle-orm'
import { db } from '../../db/index.ts'
import { vaultChunks, type VaultChunkMetadata } from '../../db/schema.ts'
import { embedTexts } from '../lib/gemini.ts'

export function chunkText(text: string, maxChars = 1200, overlap = 180): string[] {
    const cleaned = text.trim()
    if (!cleaned) return []
    const chunks: string[] = []
    let cursor = 0

    while (cursor < cleaned.length) {
        let end = Math.min(cleaned.length, cursor + maxChars)
        if (end < cleaned.length) {
            const breakIdx = cleaned.lastIndexOf('\n', end)
            if (breakIdx > cursor + maxChars * 0.5) {
                end = breakIdx
            }
        }
        const piece = cleaned.slice(cursor, end).trim()
        if (piece.length > 0) {
            chunks.push(piece)
        }
        if (end >= cleaned.length) break
        cursor = Math.max(cursor + 1, end - overlap)
    }
    return chunks
}

export async function indexDocumentChunks(params: {
    userId: string
    companyId?: number | null
    documentId: number | null
    sourceType: 'document' | 'profile'
    text: string
    metadata: VaultChunkMetadata
}): Promise<number> {
    const chunks = chunkText(params.text)
    if (chunks.length === 0) return 0

    // Remove stale chunks for this source before re-indexing
    if (params.documentId !== null) {
        await db.delete(vaultChunks).where(and(eq(vaultChunks.userId, params.userId), eq(vaultChunks.documentId, params.documentId)))
    } else if (params.companyId) {
        await db
            .delete(vaultChunks)
            .where(
                and(
                    eq(vaultChunks.userId, params.userId),
                    eq(vaultChunks.companyId, params.companyId),
                    eq(vaultChunks.sourceType, 'profile'),
                    isNull(vaultChunks.documentId)
                )
            )
    } else {
        await db
            .delete(vaultChunks)
            .where(and(eq(vaultChunks.userId, params.userId), eq(vaultChunks.sourceType, 'profile'), isNull(vaultChunks.documentId)))
    }

    let vectors: number[][] = []
    if (process.env.GEMINI_API_KEY) {
        try {
            vectors = await embedTexts(chunks)
        } catch (error) {
            console.warn('Gemini embedding failed, storing text chunks without vector:', error)
        }
    }

    const rows = chunks.map((content, idx) => ({
        userId: params.userId,
        companyId: params.companyId ?? null,
        documentId: params.documentId,
        sourceType: params.sourceType,
        chunkIndex: idx,
        content,
        metadata: params.metadata,
        embedding: vectors[idx] ?? null
    }))

    await db.insert(vaultChunks).values(rows)
    return rows.length
}

export interface RetrievedVaultChunk {
    id: number
    sourceType: string
    documentId: number | null
    content: string
    metadata: VaultChunkMetadata | null
    similarity: number
}

export async function retrieveRelevantVaultChunks(params: {
    userId: string
    companyId?: number | null
    query: string
    topK?: number
}): Promise<RetrievedVaultChunk[]> {
    const limit = params.topK ?? 8
    const scopeFilter = params.companyId
        ? and(eq(vaultChunks.userId, params.userId), eq(vaultChunks.companyId, params.companyId))
        : eq(vaultChunks.userId, params.userId)

    if (process.env.GEMINI_API_KEY) {
        try {
            const [queryVec] = await embedTexts([params.query])
            if (queryVec && queryVec.length > 0) {
                const similarityExpr = sql<number>`1 - (${cosineDistance(vaultChunks.embedding, queryVec)})`
                const rows = await db
                    .select({
                        id: vaultChunks.id,
                        sourceType: vaultChunks.sourceType,
                        documentId: vaultChunks.documentId,
                        content: vaultChunks.content,
                        metadata: vaultChunks.metadata,
                        similarity: similarityExpr
                    })
                    .from(vaultChunks)
                    .where(scopeFilter)
                    .orderBy(desc(similarityExpr))
                    .limit(limit)

                if (rows.length > 0) {
                    return rows.map((r) => ({
                        ...r,
                        similarity: Number(r.similarity ?? 0)
                    }))
                }
            }
        } catch (error) {
            console.warn('pgvector similarity search fallback to keyword match:', error)
        }
    }

    // Fallback keyword retrieval over stored vault chunks
    const allRows = await db
        .select({
            id: vaultChunks.id,
            sourceType: vaultChunks.sourceType,
            documentId: vaultChunks.documentId,
            content: vaultChunks.content,
            metadata: vaultChunks.metadata
        })
        .from(vaultChunks)
        .where(scopeFilter)
        .limit(80)

    const terms = params.query
        .toLowerCase()
        .split(/\W+/)
        .filter((t) => t.length > 2)

    const scored = allRows.map((row) => {
        const lower = row.content.toLowerCase()
        const hits = terms.reduce((acc, term) => (lower.includes(term) ? acc + 1 : acc), 0)
        return {
            ...row,
            similarity: terms.length > 0 ? hits / terms.length : 0.1
        }
    })

    scored.sort((a, b) => b.similarity - a.similarity)
    return scored.slice(0, limit)
}
