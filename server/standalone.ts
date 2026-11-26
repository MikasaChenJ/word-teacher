// 打包后的独立服务：不依赖 Vite，也不依赖任何 npm 包，只用 Node 自带的功能。
// 提供页面（dist 目录）和同一套 /api。只监听 127.0.0.1，别的电脑访问不到，Windows 也不会弹防火墙提示。
import { createServer, type Server } from 'node:http'
import { APP_SIGNATURE, createApiHandler } from './api.ts'
import { createDataStore, DEFAULT_DATA_DIR } from './data-store.ts'
import { createDictStore, type DictStoreOptions } from './dict-store.ts'
import { createLogger, type Logger } from './log.ts'
import { openBrowser } from './open-browser.ts'
import { serveStatic } from './static.ts'
import { createVoiceStore, type VoiceStoreOptions } from './voice-store.ts'

/** 端口固定：没上完的课存在浏览器里，换端口或改用 localhost 就看不到了，所以绝不自动换端口。 */
export const DEFAULT_PORT = 5180

// 只让页面连自己：不加载任何外部资源，也不向外发请求。
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ')

export type AppServerOptions = {
  distDir: string
  port: number
  dataDir?: string
  audioDir?: string
  dictDir?: string
  fetchAudio?: VoiceStoreOptions['fetchAudio']
  fetchDict?: DictStoreOptions['fetchDict']
}

export function createAppServer({ distDir, port, dataDir, audioDir, dictDir, fetchAudio, fetchDict }: AppServerOptions): Server {
  const handler = createApiHandler({
    voice: createVoiceStore({ dir: audioDir, fetchAudio }),
    dict: createDictStore({ dir: dictDir, fetchDict }),
    data: createDataStore({ dir: dataDir }),
    port,
  })
  return createServer((req, res) => {
    res.setHeader('Content-Security-Policy', CSP)
    res.setHeader('Referrer-Policy', 'no-referrer')
    handler(req, res)
      .then(async (handled) => {
        if (handled) return
        if (!(await serveStatic(distDir, req, res))) {
          res.statusCode = 405
          res.end('Method not allowed')
        }
      })
      .catch((error) => {
        console.error('[server]', error)
        if (!res.headersSent) res.statusCode = 500
        res.end()
      })
  })
}

/** 看看这个端口上是什么：我们自己的词课堂、别的程序、还是空的。 */
export async function probe(port: number, timeoutMs = 1500): Promise<'ours' | 'other' | 'free'> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: AbortSignal.timeout(timeoutMs) })
    try {
      if (((await res.json()) as { app?: string }).app === APP_SIGNATURE) return 'ours'
    } catch {
      // 不是 JSON，是别的程序
    }
    return 'other'
  } catch (error) {
    return (error as { cause?: { code?: string } }).cause?.code === 'ECONNREFUSED' ? 'free' : 'other'
  }
}

export type StartResult = { code: number; server: Server | null; stop: () => Promise<void> }

/**
 * 启动。返回的 code 不为 0 表示没能启动（启动脚本据此停住窗口，让老师看到原因）。
 * 如果已经有一个词课堂在运行，就只打开浏览器、不再启动第二个。
 */
export async function start(env: Record<string, string | undefined>, logger?: Logger): Promise<StartResult> {
  const port = Number(env.WT_PORT ?? DEFAULT_PORT)
  const dataDir = env.WT_DATA_DIR ?? DEFAULT_DATA_DIR
  const distDir = env.WT_DIST
  const log = logger ?? createLogger(dataDir)
  const none: StartResult = { code: 0, server: null, stop: async () => {} }
  const url = `http://127.0.0.1:${port}`

  if (!distDir) {
    log.error('内部错误：没有指定页面目录（WT_DIST）。')
    return { ...none, code: 1 }
  }
  log.info(`词课堂启动 | Node ${process.version} | ${process.platform}/${process.arch} | 数据目录：${dataDir}`)

  const state = await probe(port)
  if (state === 'ours') {
    log.info(`词课堂已经在运行了，直接打开浏览器：${url}`)
    if (!env.WT_NO_OPEN) openBrowser(url)
    return none
  }
  if (state === 'other') {
    log.error(`${port} 端口被别的程序占用了，词课堂没法启动。\n请先关掉占用它的程序（比如另一个正在运行的开发服务），再重新启动词课堂。\n（端口是固定的，不会自动换：学生数据和没上完的课都认这个地址。）`)
    return { ...none, code: 1 }
  }

  const server = createAppServer({ distDir, port, dataDir, audioDir: env.WT_AUDIO_DIR, dictDir: env.WT_DICT_DIR })
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(port, '127.0.0.1', resolve)
    })
  } catch (error) {
    log.error(`启动失败：${error instanceof Error ? error.message : String(error)}`)
    return { ...none, code: 1 }
  }

  log.info(
    [
      '',
      '========================================',
      ' 词课堂 已启动',
      ' 浏览器会自动打开；没有打开的话，请手动访问：',
      `   ${url}`,
      ' 这个窗口要一直开着；关掉它，词课堂就退出了。',
      ` 学生数据保存在：${dataDir}`,
      '========================================',
    ].join('\n'),
  )
  if (!env.WT_NO_OPEN) openBrowser(url)
  return { code: 0, server, stop: () => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections() }) }
}
