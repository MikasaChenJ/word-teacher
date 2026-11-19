import { promises as fs } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import http, { type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createLogger } from './log.ts'
import { browserCommand } from './open-browser.ts'
import { createAppServer, probe, start } from './standalone.ts'
import { resolveStaticPath } from './static.ts'

let root: string
let dist: string
const servers: Server[] = []
const stops: Array<() => Promise<void>> = []

// 目录名里故意带空格和中文：Windows 用户名、文件夹名经常这样
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'wt 独立服务 '))
  dist = join(root, 'dist')
  await fs.mkdir(join(dist, 'assets'), { recursive: true })
  await fs.writeFile(join(dist, 'index.html'), '<!doctype html><title>词课堂</title><script type="module" src="/assets/app-abc123.js"></script>')
  await fs.writeFile(join(dist, 'assets', 'app-abc123.js'), 'console.log("app")')
  await fs.writeFile(join(dist, 'assets', 'style-def456.css'), 'body{margin:0}')
  await fs.writeFile(join(dist, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>')
  await fs.writeFile(join(root, 'secret.txt'), 'SECRET-不该被读到')
})
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop()
  for (const s of servers.splice(0)) await new Promise((r) => { s.close(r); s.closeAllConnections() })
  await rm(root, { recursive: true, force: true })
})

async function freePort() {
  const s = http.createServer()
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r))
  const port = (s.address() as AddressInfo).port
  await new Promise((r) => s.close(r))
  return port
}

async function listening() {
  const port = await freePort()
  const server = createAppServer({ distDir: dist, port, dataDir: join(root, 'data'), audioDir: join(root, 'audio'), fetchAudio: async () => Buffer.alloc(2000) })
  await new Promise<void>((r) => server.listen(port, '127.0.0.1', r))
  servers.push(server)
  return port
}

/** fetch 会自动整理掉路径里的 ..，测不了攻击写法；这里用 node:http 原样发出去 */
function raw(port: number, path: string, method = 'GET'): Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }> {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }))
    })
    req.on('error', reject)
    req.end()
  })
}

describe('静态页面', () => {
  it('首页、脚本、样式、图标：内容和类型都对', async () => {
    const port = await listening()
    const index = await raw(port, '/')
    expect(index.status).toBe(200)
    expect(index.headers['content-type']).toContain('text/html')
    expect(index.body).toContain('词课堂')
    expect((await raw(port, '/assets/app-abc123.js')).headers['content-type']).toContain('text/javascript')
    expect((await raw(port, '/assets/style-def456.css')).headers['content-type']).toContain('text/css')
    expect((await raw(port, '/logo.svg')).headers['content-type']).toBe('image/svg+xml')
  })

  it('带指纹的资源长期缓存，页面本身每次重新取', async () => {
    const port = await listening()
    expect((await raw(port, '/assets/app-abc123.js')).headers['cache-control']).toContain('immutable')
    expect((await raw(port, '/')).headers['cache-control']).toBe('no-cache')
  })

  it('每个响应都带内容安全策略：页面只能连自己', async () => {
    const port = await listening()
    for (const path of ['/', '/api/ping', '/nope']) {
      const csp = (await raw(port, path)).headers['content-security-policy'] as string
      expect(csp, path).toContain("default-src 'self'")
      expect(csp, path).toContain("connect-src 'self'")
      expect(csp, path).toContain("frame-ancestors 'none'")
    }
  })

  it('HEAD 只返回头；不存在的返回 404；目录返回 404；POST 到页面返回 405', async () => {
    const port = await listening()
    const head = await raw(port, '/', 'HEAD')
    expect(head.status).toBe(200)
    expect(head.body).toBe('')
    expect((await raw(port, '/missing.js')).status).toBe(404)
    expect((await raw(port, '/assets/')).status).toBe(404)
    expect((await raw(port, '/assets')).status).toBe(404)
    expect((await raw(port, '/', 'POST')).status).toBe(405)
  })

  it('/api 走 API，不会被当成静态文件', async () => {
    const port = await listening()
    expect(JSON.parse((await raw(port, '/api/ping')).body)).toEqual({ app: 'word-teacher', port })
  })
})

describe('不能跳出页面目录读别的文件', () => {
  // 每一种都是真实的攻击写法；secret.txt 就放在 dist 的上一级，一旦读到就会出现 SECRET
  const attacks = [
    '/../secret.txt',
    '/assets/../../secret.txt',
    '/%2e%2e/secret.txt',
    '/%2E%2E/secret.txt',
    '/..%2fsecret.txt',
    '/assets/..%2f..%2fsecret.txt',
    '/..%5csecret.txt',
    '/assets/..%5c..%5csecret.txt',
    '/..\\secret.txt',
    '/%2e%2e%5csecret.txt',
    '/....//secret.txt',
    '//secret.txt',
    '/%00',
    '/index.html%00.js',
    '/C:/Windows/win.ini',
    '/C%3A%5CWindows%5Cwin.ini',
    '/%c0%ae%c0%ae/secret.txt',
    '/%',
  ]
  it.each(attacks)('%s', async (path) => {
    const port = await listening()
    const res = await raw(port, path)
    expect(res.body).not.toContain('SECRET')
    expect([200, 400, 404]).toContain(res.status)
    if (res.status === 200) expect(res.body).toContain('词课堂') // 只可能落回 dist 里的首页，不可能是别的文件
  })

  it('resolveStaticPath：越界一律返回 null，合法路径落在根目录里', () => {
    const rootDir = join(root, 'dist')
    expect(resolveStaticPath(rootDir, '/index.html')).toBe(join(rootDir, 'index.html'))
    expect(resolveStaticPath(rootDir, '/assets/app-abc123.js')).toBe(join(rootDir, 'assets', 'app-abc123.js'))
    expect(resolveStaticPath(rootDir, '/中文 目录/文件.js')).toBe(join(rootDir, '中文 目录', '文件.js'))
    for (const bad of ['/..', '/../x', '/a/../../x', '/%2e%2e/x', '/a\\..\\..\\x', '/C:/x', '/x\0y', '/%E0%A4%A']) expect(resolveStaticPath(rootDir, bad), bad).toBeNull()
  })
})

describe('端口探测与启动', () => {
  it('probe：空闲 / 我们自己的服务 / 别的程序', async () => {
    const free = await freePort()
    expect(await probe(free)).toBe('free')
    expect(await probe(await listening())).toBe('ours')
    const other = http.createServer((_req, res) => res.end('hello from another app'))
    await new Promise<void>((r) => other.listen(0, '127.0.0.1', r))
    servers.push(other)
    expect(await probe((other.address() as AddressInfo).port)).toBe('other')
    const silent = http.createServer(() => {}) // 接了连接但不回话
    await new Promise<void>((r) => silent.listen(0, '127.0.0.1', r))
    servers.push(silent)
    expect(await probe((silent.address() as AddressInfo).port, 300)).toBe('other')
  })

  const env = (port: number) => ({ WT_PORT: String(port), WT_DATA_DIR: join(root, 'data'), WT_AUDIO_DIR: join(root, 'audio'), WT_DIST: dist, WT_NO_OPEN: '1' })

  it('端口空闲：启动成功，页面和 API 都能访问，数据目录下有日志', async () => {
    const port = await freePort()
    const r = await start(env(port), createLogger(join(root, 'data')))
    stops.push(r.stop)
    expect(r.code).toBe(0)
    expect(r.server).not.toBeNull()
    expect((await raw(port, '/')).body).toContain('词课堂')
    expect(JSON.parse((await raw(port, '/api/ping')).body).app).toBe('word-teacher')
    expect(await fs.readFile(join(root, 'data', 'logs', 'server.log'), 'utf8')).toContain('词课堂启动')
  })

  it('已经有一个词课堂在运行：不启动第二个，直接成功退出', async () => {
    const port = await freePort()
    const first = await start(env(port), createLogger(join(root, 'data')))
    stops.push(first.stop)
    const second = await start(env(port), createLogger(join(root, 'data')))
    expect(second.code).toBe(0)
    expect(second.server).toBeNull()
  })

  it('端口被别的程序占了：启动失败（非 0），明确说明，不会换端口', async () => {
    const other = http.createServer((_req, res) => res.end('not us'))
    await new Promise<void>((r) => other.listen(0, '127.0.0.1', r))
    servers.push(other)
    const port = (other.address() as AddressInfo).port
    const r = await start(env(port), createLogger(join(root, 'data')))
    expect(r.code).toBe(1)
    expect(r.server).toBeNull()
    expect(await fs.readFile(join(root, 'data', 'logs', 'server.log'), 'utf8')).toContain('被别的程序占用了')
  })

  it('没有指定页面目录：启动失败', async () => {
    const r = await start({ WT_PORT: String(await freePort()), WT_DATA_DIR: join(root, 'data'), WT_NO_OPEN: '1' }, createLogger(join(root, 'data')))
    expect(r.code).toBe(1)
  })
})

describe('打开浏览器的命令', () => {
  const url = 'http://127.0.0.1:5180'
  it('Windows：cmd /c start "" 地址（空标题那个 "" 必须有，否则带特殊字符的地址会被当成窗口标题）', () => {
    expect(browserCommand(url, 'win32')).toEqual({ command: 'cmd', args: ['/c', 'start', '', url] })
  })
  it('Mac：open', () => {
    expect(browserCommand(url, 'darwin')).toEqual({ command: 'open', args: [url] })
  })
  it('其他系统：xdg-open', () => {
    expect(browserCommand(url, 'linux')).toEqual({ command: 'xdg-open', args: [url] })
  })
})

describe('日志', () => {
  it('同时写到文件，超过 1 MB 换新文件，写不进去也不会抛错', async () => {
    const log = createLogger(join(root, 'logs-test'))
    log.info('第一行')
    log.error('出错了', new Error('boom'))
    const text = await fs.readFile(log.file, 'utf8')
    expect(text).toContain('INFO  第一行')
    expect(text).toContain('ERROR 出错了')
    expect(text).toContain('boom')
    await fs.appendFile(log.file, 'x'.repeat(1024 * 1024 + 10))
    log.info('换新文件之后')
    expect(await fs.readFile(log.file, 'utf8')).toContain('换新文件之后')
    expect((await fs.readdir(join(root, 'logs-test', 'logs'))).sort()).toEqual(['server.log', 'server.old.log'])
    // 日志目录建不出来（路径是个文件）：不抛错
    await fs.writeFile(join(root, 'afile'), 'x')
    expect(() => createLogger(join(root, 'afile')).info('照样能用')).not.toThrow()
  })

  it('打包后的服务靠 import.meta.url 找 dist：Windows 风格的地址（带中文、空格、盘符）能还原成正确的 Windows 路径', () => {
    // { windows: true } 让 Mac 上也按 Windows 的规则解析，所以能在没有 Windows 的情况下验证这条逻辑
    const win = (file: string) => fileURLToPath(new URL('./dist', file), { windows: true })
    expect(win('file:///C:/Users/老师/词课堂 软件/WordClass/app/server.mjs')).toBe('C:\\Users\\老师\\词课堂 软件\\WordClass\\app\\dist')
    expect(win('file:///D:/WordClass/app/server.mjs')).toBe('D:\\WordClass\\app\\dist')
    expect(fileURLToPath(new URL('./dist', 'file:///Users/老师/词课堂 软件/app/server.mjs'))).toBe('/Users/老师/词课堂 软件/app/dist')
  })
})
