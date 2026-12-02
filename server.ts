import path from 'node:path'
import express, { type NextFunction, type Request, type Response } from 'express'
import multer from 'multer'
import { createRateLimiter, sanitizeErrorMessage, securityHeadersMiddleware } from './src/server/lib/security.ts'
import { autom8Router } from './src/server/routes/autom8.ts'
import { flowiseCompatRouter } from './src/server/routes/flowiseCompat.ts'

const PORT = 3000
const HOST = '0.0.0.0'
const isProduction = process.env.NODE_ENV === 'production'

async function startServer() {
    const app = express()
    app.disable('x-powered-by')
    app.set('trust proxy', 1)

    app.use(securityHeadersMiddleware)
    app.use(express.json({ limit: '10mb' }))
    app.use(express.urlencoded({ extended: true, limit: '10mb' }))

    const generalApiLimiter = createRateLimiter({
        windowMs: 60 * 1000,
        max: 240,
        keyPrefix: 'api'
    })

    const heavyAiOrUploadLimiter = createRateLimiter({
        windowMs: 60 * 1000,
        max: 35,
        keyPrefix: 'ai_heavy',
        message: 'AI processing rate limit reached. Please wait a moment before running another request.'
    })

    app.use('/api', generalApiLimiter)
    app.use(
        [
            '/api/autom8/tenders',
            '/api/autom8/vault/documents',
            '/api/autom8/proposals/generate',
            '/api/v1/internal-prediction',
            '/api/v1/agentflowv2-generator',
            '/api/v1/tender-command'
        ],
        heavyAiOrUploadLimiter
    )

    app.get('/api/health', (_req, res) => {
        res.json({ status: 'ok', service: 'autom8' })
    })

    // Autom8 Tender Automation & Compliance API
    app.use('/api/autom8', autom8Router)

    // Preserved & Tender-Enhanced Flowise Agentflow Engine API
    app.use('/api/v1', flowiseCompatRouter)

    if (!isProduction) {
        const { createServer: createViteServer } = await import('vite')
        const vite = await createViteServer({
            server: { middlewareMode: true, allowedHosts: true },
            appType: 'spa'
        })
        app.use(vite.middlewares)
    } else {
        const distDir = path.resolve(process.cwd(), 'dist', 'client')
        app.use(express.static(distDir))
        app.use((_req, res) => {
            res.sendFile(path.join(distDir, 'index.html'))
        })
    }

    // Global error handler — prevents stack trace or internal DB error leakage
    app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
        if (err instanceof multer.MulterError) {
            res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({
                error: err.code === 'LIMIT_FILE_SIZE' ? 'Uploaded file exceeds the 25 MB size limit.' : 'Invalid file upload payload.'
            })
            return
        }
        if (err instanceof SyntaxError && 'body' in err) {
            res.status(400).json({ error: 'Malformed JSON request body.' })
            return
        }
        console.error('Unhandled server error:', err)
        res.status(500).json({
            error: sanitizeErrorMessage(err, 'An unexpected server error occurred.')
        })
    })

    app.listen(PORT, HOST, () => {
        console.info(`Autom8 server listening on http://${HOST}:${PORT}`)
    })
}

startServer().catch((err) => {
    console.error('Failed to start Autom8 server:', err)
    process.exit(1)
})
