import { prisma } from '../../config/prisma.js'
import { env } from '../../config/env.js'
import { randomToken, safeEqual } from '../../utils/crypto.js'
import { hashPassword } from '../../utils/password.js'

export type UserRole = 'admin' | 'user'

async function hasNoUsers() {
  return (await prisma.user.count()) === 0
}

export function verifyAdminSetupToken(provided: string | undefined) {
  if (!env.ADMIN_SETUP_TOKEN || !provided) return false
  return safeEqual(provided.trim(), env.ADMIN_SETUP_TOKEN)
}

export async function getRegistrationState() {
  const noUsers = await hasNoUsers()
  const setupRequired = noUsers && Boolean(env.ADMIN_SETUP_TOKEN)
  return {
    open: env.ALLOW_REGISTRATION,
    setupRequired,
  }
}

// Google sign-in for an existing email logs into that account. A new email creates an
// account only while public registration is explicitly enabled (and never claims the
// first admin account when ALLOW_REGISTRATION=false or ADMIN_SETUP_TOKEN is configured).
export async function findOrCreateGoogleUser(email: string, name: string) {
  const existing = await prisma.user.findUnique({ where: { email } })
  if (existing) return prisma.user.update({ where: { id: existing.id }, data: { name } })
  if (!env.ALLOW_REGISTRATION) return null

  return prisma.$transaction(async (tx) => {
    const userCount = await tx.user.count()
    if (userCount === 0 && env.ADMIN_SETUP_TOKEN) return null
    return tx.user.create({
      data: {
        email,
        name,
        passwordHash: await hashPassword(randomToken(32)),
        role: userCount === 0 ? 'admin' : 'user',
      },
    })
  }, { isolationLevel: 'Serializable' })
}
