import { promises as fs } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { emptyData } from '../src/data/actions'
import { makeExport } from '../src/data/schema'
import { createApiHandler, isAllowedHost } from './api.ts'
import { createDataStore } from './data-store.ts'
import { createDictStore } from './dict-store.ts'
import { createVoiceStore } from './voice-store.ts'

let root: string
let server: http.Server
let port: number

async function start(maxBodyBytes?: number) {
  const voice = createVoiceStore({ dir: join(root, 'audio'), fetchAudio: async () => Buffer.alloc(2000, 7) })
  const dict = createDictStore({ dir: join(root, 'dict'), fetchDict: async (w) => ({ word: w, trs: [{ pos: 'n.', tran: '释义' }] }) })
  const data = createDataStore({ dir: join(root, 'data') })
  // 先监听拿到随机端口，再创建 handler（Host 检查需要知道端口）
  server = http.createServer()
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  port = (server.address() as AddressInfo).port
  const handler = createApiHandler({ voice, dict, data, port, maxBodyBytes })
  server.on('request', (req, res) => {
    handler(req, res).then((handled) => {
      if (!handled) {
        res.statusCode = 200
        res.end('not-api')
      }
    })
  })
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'wt api '))
  await start()
})
afterEach(async () => {
  await new Promise((r) => server.close(r))
  await rm(root, { recursive: true, force: true })
})

type Reply = { status: number; headers: http.IncomingHttpHeaders; body: string; json: () => any }

/** 用 node:http 发请求：fetch 不让改 Host，测不了主机检查 */
function call(method: string, path: string, { body, headers = {}, host }: { body?: unknown; headers?: Record<string, string>; host?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const payload = body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)
    const req = http.request({ host: '127.0.0.1', port, method, path, headers: { ...(host ? { Host: host } : {}), ...(payload ? { 'Content-Type': 'application/json' } : {}), ...headers } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: text, json: () => JSON.parse(text) })
      })
    })
    req.on('error', reject)
    if (payload) req.write(payload)
    req.end()
  })
}
const WRITE = { 'x-wt': '1' }
const addStudent = (id: string) => ({ action: { type: 'add-student', id, name: `学生${id}`, note: '', wordbookId: null, now: 1 } })

describe('基本', () => {
  it('ping 返回应用标记，不是 /api 的路径交给后面处理', async () => {
    expect((await call('GET', '/api/ping')).json()).toEqual({ app: 'word-teacher', port })
    expect((await call('GET', '/index.html')).body).toBe('not-api')
  })

  it('不存在的接口返回 404', async () => {
    const r = await call('GET', '/api/nope')
    expect(r.status).toBe(404)
    expect(r.json().error).toBeTruthy()
  })

  it('响应里没有任何跨站许可头', async () => {
    const r = await call('GET', '/api/ping', { headers: { Origin: 'https://evil.example' } })
    expect(r.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('词典接口返回有道结构化释义，非法词返回 502', async () => {
    const ok = await call('GET', '/api/dict?w=rough')
    expect(ok.status).toBe(200)
    expect(ok.json()).toEqual({ entry: { word: 'rough', trs: [{ pos: 'n.', tran: '释义' }] } })
    expect((await call('GET', '/api/dict?w=')).status).toBe(502)
  })
})

describe('安全', () => {
  it('Host 不是 127.0.0.1 / localhost（DNS 重绑定）：拒绝，读不到数据', async () => {
    for (const host of ['evil.example:' + port, 'evil.example', `127.0.0.1.evil.example:${port}`, `127.0.0.1:${port + 1}`]) {
      const r = await call('GET', '/api/data', { host })
      expect(r.status, host).toBe(403)
      expect(r.body).not.toContain('students')
    }
    expect((await call('GET', '/api/data', { host: `localhost:${port}` })).status).toBe(200)
    expect((await call('GET', '/api/data', { host: `LOCALHOST:${port}` })).status).toBe(200)
  })

  it('isAllowedHost', () => {
    expect(isAllowedHost('127.0.0.1:5180', 5180)).toBe(true)
    expect(isAllowedHost('localhost:5180', 5180)).toBe(true)
    expect(isAllowedHost('localhost', 5180)).toBe(false)
    expect(isAllowedHost(undefined, 5180)).toBe(false)
    expect(isAllowedHost('[::1]:5180', 5180)).toBe(false)
  })

  it('写操作必须带自定义请求头，否则拒绝，数据不变', async () => {
    const r = await call('POST', '/api/data/action', { body: addStudent('A') })
    expect(r.status).toBe(403)
    expect((await call('GET', '/api/data')).json().data.students).toHaveLength(0)
    expect((await call('POST', '/api/voice/clear')).status).toBe(403)
    expect((await call('POST', '/api/data/replace', { body: { data: emptyData() } })).status).toBe(403)
  })

  it('跨站请求的预检（OPTIONS）被拒绝，且不返回任何 CORS 许可', async () => {
    const r = await call('OPTIONS', '/api/data/action', { headers: { Origin: 'https://evil.example', 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'x-wt' } })
    expect(r.status).toBe(403)
    expect(r.headers['access-control-allow-origin']).toBeUndefined()
  })

  it('请求体太大返回 413', async () => {
    await new Promise((r) => server.close(r))
    await start(1024)
    const r = await call('POST', '/api/data/action', { headers: WRITE, body: { action: { type: 'add-student', id: 'x', name: 'a'.repeat(5000), note: '', wordbookId: null, now: 1 } } }).catch(() => ({ status: 413 }))
    expect(r.status).toBe(413)
  })
})

describe('数据', () => {
  it('一开始没有文件；修改后能读回来，并带着数据目录信息', async () => {
    const first = (await call('GET', '/api/data')).json()
    expect(first).toMatchObject({ exists: false, notice: null })
    expect((await call('POST', '/api/data/action', { headers: WRITE, body: addStudent('A') })).status).toBe(200)
    const after = (await call('GET', '/api/data')).json()
    expect(after.exists).toBe(true)
    expect(after.data.students.map((s: { id: string }) => s.id)).toEqual(['A'])
    expect(after.info.dir).toBe(join(root, 'data'))
    expect(typeof after.revision).toBe('string')
  })

  it('无法识别的操作、坏 JSON 都是 400', async () => {
    expect((await call('POST', '/api/data/action', { headers: WRITE, body: { action: { type: 'drop-everything' } } })).status).toBe(400)
    expect((await call('POST', '/api/data/action', { headers: WRITE, body: '{坏的' })).status).toBe(400)
    expect((await call('POST', '/api/data/action', { headers: WRITE, body: {} })).status).toBe(400)
  })

  it('内容格式不对的操作：400，数据文件不会被写坏', async () => {
    await call('POST', '/api/data/action', { headers: WRITE, body: addStudent('A') })
    const before = await fs.readFile(join(root, 'data', 'data.json'), 'utf8')
    const bad = [
      { type: 'import-wordbook', mode: 'new', id: 'B', name: '坏词库', words: 'not-an-array', now: 1 },
      { type: 'import-wordbook', mode: 'new', id: 'B', name: '坏词库', words: [{ id: 'x' }], now: 1 },
      { type: 'add-student', id: 'Z', note: '', wordbookId: null, now: 1 }, // 没有 name：reducer 里会抛 TypeError
      { type: 'finish-lesson', lesson: {}, reviewPlan: { count: 5, dueOn: '2026-02-30', dueTime: '16:30' } },
      { type: 'finish-lesson', lesson: {}, reviewPlan: { count: 5, dueOn: '2026-03-01', dueTime: '' } },
      { type: 'finish-lesson', lesson: {}, reviewPlan: { count: 0, dueOn: '2026-03-01', dueTime: '16:30' } },
      { type: 'finish-lesson', lesson: {}, reviewPlan: { count: 11, dueOn: '2026-03-01', dueTime: '16:30' } },
      { type: 'finish-lesson', lesson: {}, reviewPlan: { count: 2.5, dueOn: '2026-03-01', dueTime: '16:30' } },
      { type: 'rebuild-review-plan', lessonId: 'L1', studentId: 'A', plan: { count: 11, dueOn: '2026-03-01', dueTime: '16:30' } },
    ]
    for (const action of bad) {
      const r = await call('POST', '/api/data/action', { headers: WRITE, body: { action } })
      expect(r.status, JSON.stringify(action)).toBe(400)
    }
    expect(await fs.readFile(join(root, 'data', 'data.json'), 'utf8')).toBe(before)
  })

  it('没走到小结的课（或残缺的课堂数据）提交"完成"：什么都不记，文件完全没变', async () => {
    await call('POST', '/api/data/action', { headers: WRITE, body: addStudent('A') })
    const before = await fs.readFile(join(root, 'data', 'data.json'), 'utf8')
    for (const lesson of [{}, { stage: 'posttest', id: 'L1', studentId: 'A', wordbookId: 'B' }]) {
      const r = await call('POST', '/api/data/action', { headers: WRITE, body: { action: { type: 'finish-lesson', lesson } } })
      expect(r.status).toBe(200)
    }
    expect(await fs.readFile(join(root, 'data', 'data.json'), 'utf8')).toBe(before)
  })

  it('整体替换：校验不过返回 400 并说明原因；通过则替换，并先备份旧数据', async () => {
    await call('POST', '/api/data/action', { headers: WRITE, body: addStudent('old') })
    const bad = await call('POST', '/api/data/replace', { headers: WRITE, body: { data: { version: 1, students: [{ id: 'x' }], wordbooks: [], history: [], progress: {} } } })
    expect(bad.status).toBe(400)
    expect(bad.json().error).toContain('姓名')
    const good = await call('POST', '/api/data/replace', { headers: WRITE, body: { data: { ...emptyData(), students: [{ id: 'new', name: '新学生', note: '', wordbookId: null, createdAt: 1 }] } } })
    expect(good.status).toBe(200)
    expect((await call('GET', '/api/data')).json().data.students.map((s: { id: string }) => s.id)).toEqual(['new'])
    const backups = (await fs.readdir(join(root, 'data', 'backups'))).filter((n) => n.startsWith('before-import-'))
    expect(backups).toHaveLength(1)
    expect(JSON.parse(await fs.readFile(join(root, 'data', 'backups', backups[0]!), 'utf8')).students[0].id).toBe('old')
  })

  it('导入备份前的检查：认带标记的导出文件，拒绝别的应用的文件和更新版本的格式', async () => {
    const data = { ...emptyData(), students: [{ id: 'S', name: '小明', note: '', wordbookId: null, createdAt: 1 }] }
    const ok = await call('POST', '/api/data/check-import', { headers: WRITE, body: { text: JSON.stringify(makeExport(data, 1)) } })
    expect(ok.status).toBe(200)
    expect(ok.json().summary).toEqual({ students: 1, wordbooks: 0, lessons: 0 })
    const raw = await call('POST', '/api/data/check-import', { headers: WRITE, body: { text: JSON.stringify(data) } })
    expect(raw.status).toBe(200) // 直接是数据文件也认
    const other = await call('POST', '/api/data/check-import', { headers: WRITE, body: { text: JSON.stringify({ app: 'other-app', format: 1, data }) } })
    expect(other.status).toBe(400)
    expect(other.json().error).toContain('不是「词课堂」')
    const newer = await call('POST', '/api/data/check-import', { headers: WRITE, body: { text: JSON.stringify({ app: 'word-teacher', format: 99, data }) } })
    expect(newer.json().error).toContain('更新的版本')
    expect((await call('POST', '/api/data/check-import', { headers: WRITE, body: { text: '随便什么文字' } })).status).toBe(400)
  })
})

describe('发音接口', () => {
  it('第一次下载、之后读缓存；统计；清空需要请求头', async () => {
    const a = await call('GET', '/api/voice?w=Hello')
    expect(a.status).toBe(200)
    expect(a.headers['content-type']).toBe('audio/mpeg')
    expect(a.body.length).toBe(2000)
    expect((await call('GET', '/api/voice/stats')).json()).toMatchObject({ files: 1 })
    expect((await call('POST', '/api/voice/clear', { headers: WRITE })).json()).toEqual({ removed: 1 })
    expect((await call('GET', '/api/voice?w=')).status).toBe(502)
  })
})
