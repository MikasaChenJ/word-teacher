// 打包后的入口：node server.mjs
import { fileURLToPath } from 'node:url'
import { createLogger } from './log.ts'
import { DEFAULT_DATA_DIR } from './data-store.ts'
import { start } from './standalone.ts'

const env = { ...process.env }
// 页面目录默认在 server.mjs 旁边的 dist
env.WT_DIST ??= fileURLToPath(new URL('./dist', import.meta.url))

const log = createLogger(env.WT_DATA_DIR ?? DEFAULT_DATA_DIR)
process.on('uncaughtException', (error) => {
  log.error('未处理的错误：', error)
  process.exit(1)
})
process.on('unhandledRejection', (error) => log.error('未处理的异步错误：', error))

const result = await start(env, log)
if (!result.server) process.exit(result.code)

const quit = (signal: string) => {
  log.info(`收到 ${signal}，词课堂退出。`)
  void result.stop().then(() => process.exit(0))
}
process.on('SIGINT', () => quit('SIGINT'))
process.on('SIGTERM', () => quit('SIGTERM'))
