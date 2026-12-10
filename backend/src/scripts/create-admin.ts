import readline from 'node:readline'
import { z } from 'zod'
import { prisma } from '../config/prisma.js'
import { hashPassword } from '../utils/password.js'

// Protected server-side administrator bootstrap CLI.
// Usage:
//   npm run admin:create -- --email admin@example.com --name "Admin"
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

function promptLine(question: string, hidden = false): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    if (!hidden || !process.stdin.isTTY) {
      rl.question(question, (answer) => {
        rl.close()
        resolve(answer.trim())
      })
      return
    }
    const origWrite = (rl as any)._writeToOutput
    ;(rl as any)._writeToOutput = (str: string) => {
      if (str.startsWith(question)) origWrite.call(rl, question)
      else if (str === '\r\n' || str === '\n') origWrite.call(rl, str)
    }
    rl.question(question, (answer) => {
      rl.close()
      process.stdout.write('\n')
      resolve(answer)
    })
  })
}

async function main() {
  const emailInput = getArg('--email') || process.env.ADMIN_EMAIL || (await promptLine('Admin email: '))
  const nameInput = getArg('--name') || process.env.ADMIN_NAME || (await promptLine('Admin name [Administrator]: ')) || 'Administrator'
  const passwordInput = process.env.ADMIN_PASSWORD || (await promptLine('Admin password (min 8 chars): ', true))
  const force = hasFlag('--force')

  const parsed = z.object({
    email: z.string().trim().email(),
    name: z.string().trim().min(2).max(191),
    password: z.string().min(8),
  }).parse({ email: emailInput, name: nameInput, password: passwordInput })

  const passwordHash = await hashPassword(parsed.password)

  const user = await prisma.$transaction(async (tx) => {
    const adminCount = await tx.user.count({ where: { role: 'admin' } })
    if (adminCount > 0 && !force) {
      throw new Error('An administrator account already exists. Pass --force to create an additional administrator.')
    }
    const existing = await tx.user.findUnique({ where: { email: parsed.email.toLowerCase() } })
    if (existing) {
      throw new Error(`A user with email ${parsed.email} already exists.`)
    }
    return tx.user.create({
      data: {
        email: parsed.email.toLowerCase(),
        name: parsed.name,
        passwordHash,
        role: 'admin',
        status: 'active',
      },
      select: { id: true, email: true, name: true, role: true },
    })
  }, { isolationLevel: 'Serializable' })

  console.log(`Created administrator account: ${user.email} (${user.id})`)
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error)
    process.exitCode = 1
  })
  .finally(async () => {
    await prisma.$disconnect()
  })
