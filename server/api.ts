// 本机服务的 API。开发服务器、预览服务器和打包后的独立服务共用这一份。
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describeData, parseExport, validateAppData } from '../src/data/schema'
import type { DataAction } from '../src/data/actions'
import { isValidReviewPlan } from '../src/data/review'
import { InvalidDataError, type DataStore } from './data-store.ts'
import type { DictStore } from './dict-store.ts'
import type { VoiceStore } from './voice-store.ts'

export const APP_SIGNATURE = 'word-teacher'
export const DEFAULT_MAX_BODY = 25 * 1024 * 1024

export type ApiDeps = {
  voice: VoiceStore
  dict?: DictStore
  data: DataStore
  /** 服务监听的端口，用来检查请求的 Host */
  port: number
  maxBodyBytes?: number
}

const ACTION_TYPES = new Set(['add-student', 'update-student', 'delete-student', 'import-wordbook', 'rename-wordbook', 'update-word', 'delete-wordbook', 'finish-lesson', 'finish-review', 'set-note', 'rebuild-review-plan', 'schedule-review', 'reschedule-review', 'postpone-overdue-reviews', 'delete-review', 'set-duration', 'set-lesson-comment', 'save-feedback'])

/**
 * 只认 127.0.0.1 和 localhost。别的网页可以用"DNS 重绑定"让自己的域名指向本机，
 * 那样浏览器会带着它自己的域名当 Host，在这里被拒绝，读不到学生数据。
 */
export function isAllowedHost(host: string | undefined, port: number) {
  if (!host) return false
  const h = host.toLowerCase()
  return h === `127.0.0.1:${port}` || h === `localhost:${port}`
}

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}

async function readJson(req: IncomingMessage, limit: number): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > limit) {
      req.destroy()
      throw new HttpError(413, '请求内容太大')
    }
    chunks.push(chunk as Buffer)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, '请求内容不是有效的 JSON')
  }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** 返回 true 表示这个请求是 /api 的，已经处理完；false 表示不是，让后面的中间件接着处理。 */
export function createApiHandler(deps: ApiDeps) {
  const limit = deps.maxBodyBytes ?? DEFAULT_MAX_BODY

  return async (req: IncomingMessage, res: ServerResponse): Promise<boolean> => {
    const url = new URL(req.url ?? '/', 'http://local')
    if (!url.pathname.startsWith('/api/')) return false
    const route = `${req.method} ${url.pathname}`

    try {
      if (!isAllowedHost(req.headers.host, deps.port)) throw new HttpError(403, '不允许这个访问地址，请用 http://127.0.0.1:' + deps.port)
      // 所有会改数据的请求都必须带自定义请求头：别的网页发来的跨站请求会先被浏览器拦下
      const isWrite = req.method === 'POST' || req.method === 'PUT' || req.method === 'DELETE'
      if (isWrite && req.headers['x-wt'] !== '1') throw new HttpError(403, '缺少请求头')
      if (req.method === 'OPTIONS') throw new HttpError(403, '不接受跨站请求')

      switch (route) {
        case 'GET /api/ping':
          send(res, 200, { app: APP_SIGNATURE, port: deps.port })
          return true

        case 'GET /api/voice': {
          const buf = await deps.voice.get(url.searchParams.get('w') ?? '').catch((e: unknown) => {
            throw new HttpError(502, e instanceof Error ? e.message : '发音下载失败')
          })
          res.statusCode = 200
          res.setHeader('Content-Type', 'audio/mpeg')
          res.setHeader('Content-Length', buf.length)
          res.setHeader('Cache-Control', 'no-cache')
          res.end(buf)
          return true
        }
        case 'GET /api/voice/stats':
          send(res, 200, await deps.voice.stats())
          return true
        case 'POST /api/voice/clear':
          send(res, 200, await deps.voice.clear())
          return true

        case 'GET /api/dict': {
          if (!deps.dict) throw new HttpError(404, '未启用词典查询')
          const entry = await deps.dict.get(url.searchParams.get('w') ?? '').catch((e: unknown) => {
            throw new HttpError(502, e instanceof Error ? e.message : '有道词典查询失败')
          })
          send(res, 200, { entry })
          return true
        }

        case 'GET /api/data': {
          const [loaded, info] = await Promise.all([deps.data.load(), deps.data.info()])
          send(res, 200, { ...loaded, info })
          return true
        }
        case 'POST /api/data/action': {
          const body = await readJson(req, limit)
          const action = isObject(body) ? body.action : undefined
          if (!isObject(action) || typeof action.type !== 'string' || !ACTION_TYPES.has(action.type)) throw new HttpError(400, '无法识别的操作')
          if (action.type === 'finish-lesson' && action.reviewPlan !== undefined && !isValidReviewPlan(action.reviewPlan)) {
            throw new HttpError(400, '请选择有效的首次复习日期、时间和复习次数')
          }
          if (action.type === 'rebuild-review-plan' && (typeof action.lessonId !== 'string' || typeof action.studentId !== 'string' || !isValidReviewPlan(action.plan))) {
            throw new HttpError(400, '请选择课程、有效的复习日期、时间和次数')
          }
          const result = await deps.data.apply(action as unknown as DataAction).catch((e: unknown) => {
            if (e instanceof InvalidDataError) throw new HttpError(400, e.message)
            // 前端发来的格式有误，reducer 里读不到字段而抛错：同样是调用方的问题
            if (e instanceof TypeError) throw new HttpError(400, '操作的内容格式不对')
            throw e
          })
          send(res, 200, result)
          return true
        }
        case 'POST /api/data/replace': {
          const body = await readJson(req, limit)
          const checked = validateAppData(isObject(body) ? body.data : undefined)
          if (!checked.ok) throw new HttpError(400, checked.error)
          send(res, 200, await deps.data.replace(checked.data))
          return true
        }
        case 'POST /api/data/check-import': {
          // 导入备份前先在服务端校验并给出摘要，界面据此让用户确认
          const body = await readJson(req, limit)
          const checked = parseExport(typeof (isObject(body) ? body.text : undefined) === 'string' ? (body as { text: string }).text : '')
          if (!checked.ok) throw new HttpError(400, checked.error)
          send(res, 200, { summary: describeData(checked.data), data: checked.data })
          return true
        }
        default:
          throw new HttpError(404, '没有这个接口')
      }
    } catch (error) {
      if (error instanceof HttpError) {
        if (!res.headersSent) send(res, error.status, { error: error.message })
        return true
      }
      console.error('[api]', route, error)
      if (!res.headersSent) send(res, 500, { error: '本机服务出错了，详情见日志。' })
      return true
    }
  }
}
