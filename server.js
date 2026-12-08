import { register } from 'tsx/esm/api'

register()
await import('./apps/server/src/server.ts')
