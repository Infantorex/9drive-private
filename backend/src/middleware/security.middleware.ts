import type { NextFunction, Request, Response } from 'express'
import { env } from '../config/env.js'

type RateLimitOptions = {
  windowMs: number
  max: number
  code: string
  message: string
}

type RateLimitBucket = {
  count: number
  resetAt: number
}

function allowedFrameAncestors() {
  const origins = new Set<string>(["'self'", env.FRONTEND_URL.trim().replace(/\/+$/, '')])
  if (env.CORS_ORIGINS) {
    for (const item of env.CORS_ORIGINS.split(',')) {
      const trimmed = item.trim().replace(/\/+$/, '')
      if (trimmed) origins.add(trimmed)
    }
  }
  return [...origins].join(' ')
}

export function securityHeaders(req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('X-XSS-Protection', '0')
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')

  if (req.secure) {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  }

  const isPreviewRoute = req.path.startsWith('/public/') || req.path.startsWith('/files/preview/')
  if (isPreviewRoute) {
    res.setHeader('Content-Security-Policy', `frame-ancestors ${allowedFrameAncestors()}`)
  } else {
    res.setHeader('X-Frame-Options', 'DENY')
  }

  next()
}

export function createRateLimiter(options: RateLimitOptions) {
  const buckets = new Map<string, RateLimitBucket>()

  const cleanupTimer = setInterval(() => {
    const now = Date.now()
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= now) buckets.delete(key)
    }
  }, Math.max(options.windowMs, 60_000))
  cleanupTimer.unref()

  return (req: Request, res: Response, next: NextFunction) => {
    const now = Date.now()
    const key = req.ip || req.socket.remoteAddress || 'unknown'
    const existing = buckets.get(key)

    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + options.windowMs })
      res.setHeader('RateLimit-Limit', String(options.max))
      res.setHeader('RateLimit-Remaining', String(Math.max(0, options.max - 1)))
      return next()
    }

    existing.count += 1
    const remaining = Math.max(0, options.max - existing.count)
    res.setHeader('RateLimit-Limit', String(options.max))
    res.setHeader('RateLimit-Remaining', String(remaining))
    res.setHeader('RateLimit-Reset', String(Math.ceil((existing.resetAt - now) / 1000)))

    if (existing.count > options.max) {
      return res.status(429).json({ code: options.code, message: options.message })
    }

    return next()
  }
}
