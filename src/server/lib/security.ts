import net from 'node:net'
import type { NextFunction, Request, Response } from 'express'

export function escapeXml(input: string): string {
    return input.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
}

export function cleanText(value: unknown, maxLength = 500): string {
    if (typeof value !== 'string') return ''
    return value.replace(/\0/g, '').trim().slice(0, maxLength)
}

export function assertAllowedEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
    if (typeof value === 'string' && (allowed as readonly string[]).includes(value)) {
        return value as T
    }
    return fallback
}

function isPrivateOrBlockedIp(ip: string): boolean {
    const cleanIp = ip.replace(/^\[|\]$/g, '').toLowerCase()
    if (!cleanIp) return true

    if (cleanIp.startsWith('::ffff:')) {
        return isPrivateOrBlockedIp(cleanIp.slice(7))
    }

    if (cleanIp === '::1' || cleanIp === '::') return true
    if (cleanIp.startsWith('fe80:') || cleanIp.startsWith('fc') || cleanIp.startsWith('fd')) return true

    const ipv4 = net.isIPv4(cleanIp)
    if (!ipv4) return net.isIPv6(cleanIp) ? false : true

    const parts = cleanIp.split('.').map((n) => Number.parseInt(n, 10))
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true

    const [a, b] = parts
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 169 && b === 254) return true
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 100 && b >= 64 && b <= 127) return true
    if (a >= 224) return true

    return false
}

export function validateSafeExternalUrl(rawUrl: string): URL {
    const trimmed = rawUrl.trim()
    let parsed: URL
    try {
        parsed = new URL(trimmed)
    } catch {
        throw new Error('Invalid URL format.')
    }

    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('Only HTTP and HTTPS URLs are permitted.')
    }
    if (parsed.username || parsed.password) {
        throw new Error('URLs containing embedded credentials are not permitted.')
    }

    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
    if (
        !host ||
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host.endsWith('.local') ||
        host.endsWith('.internal') ||
        host === 'metadata.google.internal'
    ) {
        throw new Error('Local or internal hostnames are not permitted.')
    }

    if (net.isIP(host) && isPrivateOrBlockedIp(host)) {
        throw new Error('Private, loopback, or link-local IP addresses are not permitted.')
    }

    return parsed
}

export function validateFlowDataJson(raw: unknown): string {
    const serialized = typeof raw === 'string' ? raw : JSON.stringify(raw ?? { nodes: [], edges: [] })
    if (serialized.length > 512 * 1024) {
        throw new Error('Workflow definition exceeds maximum allowed size (512 KB).')
    }
    let parsed: unknown
    try {
        parsed = JSON.parse(serialized)
    } catch {
        throw new Error('Workflow flowData must be valid JSON.')
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Workflow flowData must be a JSON object.')
    }
    const obj = parsed as { nodes?: unknown; edges?: unknown }
    if (obj.nodes !== undefined && !Array.isArray(obj.nodes)) {
        throw new Error('Workflow nodes must be an array.')
    }
    if (obj.edges !== undefined && !Array.isArray(obj.edges)) {
        throw new Error('Workflow edges must be an array.')
    }
    return serialized
}

export function sanitizeErrorMessage(error: unknown, fallback = 'Operation failed. Please verify your input and try again.'): string {
    if (!(error instanceof Error)) return fallback
    const msg = error.message || fallback
    // Prevent leaking internal database SQL/connection strings, paths, or stack traces
    if (/(ECONN|ENOTFOUND|postgres|drizzle|SELECT\s|INSERT\s|UPDATE\s|DELETE\s|\/app\/|node_modules|at\s+\w+\s+\()/i.test(msg)) {
        return fallback
    }
    return msg.slice(0, 260)
}

interface RateBucket {
    count: number
    resetAt: number
}

export function createRateLimiter(options: { windowMs: number; max: number; keyPrefix: string; message?: string }) {
    const buckets = new Map<string, RateBucket>()

    return (req: Request, res: Response, next: NextFunction) => {
        const now = Date.now()

        // Periodic pruning when map grows
        if (buckets.size > 5000) {
            for (const [key, entry] of buckets) {
                if (entry.resetAt <= now) buckets.delete(key)
            }
        }

        const actorKey = (req as { user?: { uid?: string } }).user?.uid || req.ip || 'unknown'
        const bucketKey = `${options.keyPrefix}:${actorKey}`
        const current = buckets.get(bucketKey)

        if (!current || current.resetAt <= now) {
            buckets.set(bucketKey, { count: 1, resetAt: now + options.windowMs })
            next()
            return
        }

        if (current.count >= options.max) {
            const retryAfterSec = Math.max(1, Math.ceil((current.resetAt - now) / 1000))
            res.setHeader('Retry-After', String(retryAfterSec))
            res.status(429).json({
                error: options.message || 'Too many requests. Please wait briefly before trying again.'
            })
            return
        }

        current.count += 1
        next()
    }
}

export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction) {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
    res.setHeader('X-DNS-Prefetch-Control', 'off')
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()')

    if (req.path.startsWith('/api/')) {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private')
        res.setHeader('Pragma', 'no-cache')
    }
    next()
}
