import type { NextFunction, Request, Response } from 'express'
import type { DecodedIdToken } from 'firebase-admin/auth'
import { db } from '../../db/index.ts'
import { users } from '../../db/schema.ts'
import { adminAuth } from '../lib/firebase-admin.ts'

export type SubscriptionTier = 'free' | 'pro' | 'team' | 'premium'

export interface AuthRequest extends Request {
    user?: DecodedIdToken & {
        dbRole?: string
        subscriptionTier?: SubscriptionTier
        activeCompanyId?: number | null
    }
}

export async function getOrCreateUser(uid: string, email: string, displayName?: string) {
    try {
        const result = await db
            .insert(users)
            .values({
                uid,
                email,
                displayName: displayName || email.split('@')[0]
            })
            .onConflictDoUpdate({
                target: users.uid,
                set: {
                    email,
                    ...(displayName ? { displayName } : {}),
                    updatedAt: new Date()
                }
            })
            .returning()

        return result[0]
    } catch (error) {
        console.error('Failed to sync user record:', error)
        throw new Error('Failed to synchronize user account.', { cause: error })
    }
}

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
        res.status(401).json({ error: 'Authentication required. Please sign in.' })
        return
    }

    const token = authHeader.slice('Bearer '.length).trim()
    if (!token || token.length > 4096) {
        res.status(401).json({ error: 'Authentication token is missing or invalid.' })
        return
    }

    try {
        const decodedToken = await adminAuth.verifyIdToken(token)
        if (!decodedToken.uid) {
            res.status(401).json({ error: 'Unauthorized: Account identifier missing in token.' })
            return
        }

        const dbUser = await getOrCreateUser(
            decodedToken.uid,
            decodedToken.email || `${decodedToken.uid}@autom8.local`,
            typeof decodedToken.name === 'string' ? decodedToken.name : undefined
        )

        const tier = (
            ['free', 'pro', 'team', 'premium'].includes(dbUser?.subscriptionTier || '') ? dbUser.subscriptionTier : 'pro'
        ) as SubscriptionTier

        req.user = {
            ...decodedToken,
            dbRole: dbUser?.role || 'admin',
            subscriptionTier: tier,
            activeCompanyId: dbUser?.activeCompanyId ?? null
        }
        next()
    } catch (error) {
        console.error('Firebase token verification failed:', error)
        res.status(401).json({ error: 'Unauthorized: Invalid or expired session token.' })
    }
}
