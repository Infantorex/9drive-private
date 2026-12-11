import readline from 'node:readline'
import { z } from 'zod'
import { prisma } from '../config/prisma.js'
import { hashPassword } from '../utils/password.js'

// Protected server-side administrator bootstrap CLI.
// Usage:
//   npm run admin:create -- --email admin@example.com --name "Admin"
//   npm run admin:create -- --reset-password
// Or via environment variables (recommended in automation/Docker):
//   ADMIN_EMAIL=admin@example.com ADMIN_NAME="Admin" ADMIN_PASSWORD=... npm run admin:create

function getArg(flag: string) {
  const args = process.argv.slice(2)
  const index = args.indexOf(flag)
  return index >= 0 ? args[index + 1] : undefined
}

function hasFlag(flag: string) {
  return process.argv.slice(2).includes(flag)
}

function createPrompter() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
  let maskMode = false
  const origWrite = (rl as any)._writeToOutput
  ;(rl as any)._writeToOutput = (str: string) => {
    if (!maskMode) {
      origWrite.call(rl, str)
      return
    }
    if (str === '\r\n' || str === '\n') {
      origWrite.call(rl, str)
    } else if (!str.startsWith('Admin password')) {
      origWrite.call(rl, '*')
    } else {
      origWrite.call(rl, str)
    }
  }

  return {
    ask(question: string, hidden = false): Promise<string> {
      return new Promise((resolve) => {
        maskMode = hidden && Boolean(process.stdin.isTTY)
        rl.question(question, (answer) => {
          if (maskMode) process.stdout.write('\n')
          maskMode = false
          resolve(answer.replace(/[\r\n]+$/g, ''))
        })
      })
    },
    close() {
      rl.close()
    },
  }
}

async function main() {
  const force = hasFlag('--force')
  const resetPassword = hasFlag('--reset-password')
  const prompter = createPrompter()

  try {
    const emailInput = getArg('--email') || process.env.ADMIN_EMAIL || (await prompter.ask('Admin email: '))
    const nameInput = resetPassword
      ? 'Administrator'
      : (getArg('--name') || process.env.ADMIN_NAME || (await prompter.ask('Admin name [Administrator]: ')).trim() || 'Administrator')
    const passwordInput = process.env.ADMIN_PASSWORD || (await prompter.ask('Admin password (min 8 chars): ', true))

    const parsed = z.object({
      email: z.string().trim().toLowerCase().email(),
      name: z.string().trim().min(2).max(191),
      password: z.string().min(8),
    }).parse({ email: emailInput, name: nameInput, password: passwordInput })

    const passwordHash = await hashPassword(parsed.password)

    if (resetPassword) {
      const existing = await prisma.user.findUnique({ where: { email: parsed.email } })
      if (!existing || existing.role !== 'admin') {
        throw new Error(`No administrator account found with email ${parsed.email}.`)
      }
      await prisma.user.update({ where: { id: existing.id }, data: { passwordHash, status: 'active' } })
      console.log(`Updated password for administrator: ${existing.email}`)
      return
    }

    const user = await prisma.$transaction(async (tx) => {
      const adminCount = await tx.user.count({ where: { role: 'admin' } })
      if (adminCount > 0 && !force) {
        throw new Error('An administrator account already exists. Pass --reset-password to update its password, or --force to create an additional administrator.')
      }
      const existing = await tx.user.findUnique({ where: { email: parsed.email } })
      if (existing) {
        throw new Error(`A user with email ${parsed.email} already exists.`)
      }
      return tx.user.create({
        data: {
          email: parsed.email,
          name: parsed.name,
          passwordHash,
          role: 'admin',
          status: 'active',
        },
        select: { id: true, email: true, name: true, role: true },
      })
    }, { isolationLevel: 'Serializable' })

    console.log(`Created administrator account: ${user.email} (${user.id})`)
  } finally {
    prompter.close()
  }
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
