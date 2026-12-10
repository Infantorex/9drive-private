import cors from 'cors'
import express from 'express'
import { env } from './config/env.js'
import { errorMiddleware } from './middleware/error.middleware.js'
import { createRateLimiter, securityHeaders } from './middleware/security.middleware.js'
import { authRouter } from './modules/auth/auth.routes.js'
import { providerConfigRouter } from './modules/provider-configs/provider-config.routes.js'
import { connectedAccountRouter } from './modules/connected-accounts/connected-account.routes.js'
import { storageRouter } from './modules/storage/storage.routes.js'
import { uploadRouter } from './modules/uploads/upload.routes.js'
import { fileRouter } from './modules/files/file.routes.js'
import { folderRouter } from './modules/folders/folder.routes.js'
import { publicRouter } from './modules/public/public.routes.js'
import { inviteRouter } from './modules/invites/invite.routes.js'
import { apiKeyRouter } from './modules/api-keys/api-key.routes.js'
import { publicApiRouter } from './modules/public-api/public-api.routes.js'
import { auditLogRouter } from './modules/audit-logs/audit-log.routes.js'
import { systemRouter } from './modules/system/system.routes.js'

function normalizeOrigin(origin: string) {
  return origin.trim().replace(/\/+$/, '')
}

const allowedOrigins = new Set<string>([
  normalizeOrigin(env.FRONTEND_URL),
  'capacitor://localhost',
  'https://localhost',
  'http://localhost',
])

if (env.CORS_ORIGINS) {
  for (const origin of env.CORS_ORIGINS.split(',')) {
    const normalized = normalizeOrigin(origin)
    if (normalized) allowedOrigins.add(normalized)
  }
}

const authLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 30,
  code: 'AUTH_RATE_LIMITED',
  message: 'Too many authentication attempts. Please try again later.',
})

const refreshLimiter = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 120,
  code: 'REFRESH_RATE_LIMITED',
  message: 'Too many token refresh requests. Please try again later.',
})

const publicLimiter = createRateLimiter({
  windowMs: 60_000,
  max: 180,
  code: 'RATE_LIMITED',
  message: 'Too many requests. Please slow down.',
})

export const app = express()
app.set('trust proxy', env.TRUST_PROXY_HOPS)
app.disable('x-powered-by')
app.use(securityHeaders)

app.use(cors({
  origin(origin, callback) {
    if (!origin || allowedOrigins.has(origin)) return callback(null, true)
    return callback(null, false)
  },
}))
app.use(express.json({ limit: '1mb' }))

app.get('/health', (_req, res) => res.json({ status: 'ok' }))
app.use('/auth/login', authLimiter)
app.use('/auth/register', authLimiter)
app.use('/auth/google/exchange', authLimiter)
app.use('/auth/refresh', refreshLimiter)
app.use('/public', publicLimiter)
app.use('/files/preview', publicLimiter)
app.use('/api', publicLimiter, publicApiRouter)
app.use('/public', publicRouter)
app.use('/auth', authRouter)
app.use('/api-keys', apiKeyRouter)
app.use('/provider-configs', providerConfigRouter)
app.use('/connected-accounts', connectedAccountRouter)
app.use('/storage', storageRouter)
app.use('/uploads', uploadRouter)
app.use('/files', fileRouter)
app.use('/folders', folderRouter)
app.use('/invites', inviteRouter)
app.use('/audit-logs', auditLogRouter)
app.use('/system', systemRouter)
app.use(errorMiddleware)
