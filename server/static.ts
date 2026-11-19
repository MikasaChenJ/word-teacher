import { promises as fs } from 'node:fs'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { extname, join, resolve, sep } from 'node:path'

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.txt': 'text/plain; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
}

/**
 * 把请求路径映射成 dist 目录里的文件，任何想跳出 dist 的写法都返回 null。
 * 要挡住的：`..`、百分号编码的 `%2e%2e` 和 `%2f`、Windows 的反斜杠 `..\\`、盘符 `C:`、空字节、绝对路径。
 */
export function resolveStaticPath(root: string, urlPath: string): string | null {
  let decoded: string
  try {
    decoded = decodeURIComponent(urlPath)
  } catch {
    return null
  }
  if (decoded.includes('\0')) return null
  // 统一把反斜杠当成路径分隔符（Windows 上它真的是），再逐段检查
  const parts = decoded.replace(/\\/g, '/').split('/').filter((p) => p !== '' && p !== '.')
  if (parts.some((p) => p === '..' || /^[a-zA-Z]:/.test(p))) return null
  const base = resolve(root)
  const target = resolve(join(base, ...parts))
  if (target !== base && !target.startsWith(base + sep)) return null
  return target
}

/** 处理静态文件请求。返回 false 表示这个请求不归它管（不是 GET / HEAD）。 */
export async function serveStatic(root: string, req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false
  const { pathname } = new URL(req.url ?? '/', 'http://local')
  const wanted = pathname === '/' ? '/index.html' : pathname
  const file = resolveStaticPath(root, wanted)

  let body: Buffer | null = null
  if (file) {
    try {
      const st = await fs.stat(file)
      if (st.isFile()) body = await fs.readFile(file)
    } catch {
      // 不存在
    }
  }
  if (!file || !body) {
    res.statusCode = 404
    res.setHeader('Content-Type', 'text/plain; charset=utf-8')
    res.end('Not found')
    return true
  }

  res.statusCode = 200
  res.setHeader('Content-Type', TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream')
  res.setHeader('Content-Length', body.length)
  res.setHeader('X-Content-Type-Options', 'nosniff')
  // assets 里的文件名带内容指纹，可以长期缓存；页面本身每次都重新取，更新后立刻生效
  res.setHeader('Cache-Control', wanted.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache')
  res.end(req.method === 'HEAD' ? undefined : body)
  return true
}
