import { config as loadEnv } from 'dotenv'
import { fileURLToPath } from 'node:url'
import { buildApp } from './app'
import { config } from './config'

loadEnv({ path: fileURLToPath(new URL('../../../.env', import.meta.url)), quiet: true })

const { port } = config()
const app = await buildApp({ logger: { level: 'info' } })

try {
  await app.listen({ host: process.env.HOST ?? '0.0.0.0', port })
} catch (error) {
  app.log.error(error)
  process.exit(1)
}
