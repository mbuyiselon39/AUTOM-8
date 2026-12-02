import crypto from 'node:crypto'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

function getStorageRoot(): string {
    const configured = process.env.AUTOM8_STORAGE_PATH?.trim()
    const root = configured || path.join(os.tmpdir(), 'autom8-storage')
    return path.resolve(root)
}

function sanitizeSegment(segment: string): string {
    return segment.replace(/[^a-zA-Z0-9._-]/g, '_')
}

export function resolveConfinedPath(relativeKey: string): string {
    const baseDir = getStorageRoot()
    const normalizedKey = relativeKey.replace(/^\/+/, '')
    const resolved = path.resolve(baseDir, normalizedKey)
    if (!resolved.startsWith(baseDir + path.sep)) {
        throw new Error('Invalid storage path.')
    }
    return resolved
}

export async function saveStorageFile(params: {
    userId: string
    namespace: 'vault' | 'tenders' | 'exports'
    fileName: string
    buffer: Buffer
}): Promise<string> {
    const safeUser = sanitizeSegment(params.userId)
    const safeName = sanitizeSegment(params.fileName)
    const uniquePrefix = crypto.randomBytes(8).toString('hex')
    const relativeKey = path.posix.join(params.namespace, safeUser, `${uniquePrefix}_${safeName}`)
    const fullPath = resolveConfinedPath(relativeKey)
    await fs.mkdir(path.dirname(fullPath), { recursive: true })
    await fs.writeFile(fullPath, params.buffer)
    return relativeKey
}

export async function readStorageFile(relativeKey: string): Promise<Buffer> {
    const fullPath = resolveConfinedPath(relativeKey)
    return fs.readFile(fullPath)
}

export async function deleteStorageFile(relativeKey: string): Promise<void> {
    try {
        const fullPath = resolveConfinedPath(relativeKey)
        await fs.unlink(fullPath)
    } catch (error: unknown) {
        if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
            console.warn('Failed to delete storage file:', error)
        }
    }
}
