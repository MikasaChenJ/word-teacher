// 自动化测试用的独立服务：单独的端口（默认 5181）+ 临时数据目录，和你真实的服务、真实的学生数据完全隔离。
// 注意：绝不能让 e2e 连到真实的服务（5180），第一步"清空数据重新开始"会把真实的学生清掉。
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

const vite = new URL('../node_modules/vite/bin/vite.js', import.meta.url).pathname

/**
 * E2E_PACKAGE=<解压后的 WordClass 文件夹>：不用开发版，直接对着打包产物（生产版页面 + 自带 Node + 安全策略）跑，
 * 用来确认老师实际用的那个版本没有被安全策略拦掉任何功能。
 */
const packageDir = process.env.E2E_PACKAGE

export async function startTestServer({ port = 5181, audioDir } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'wt-e2e-data-'))
  const env = { ...process.env, WT_PORT: String(port), WT_DATA_DIR: dataDir }
  // 发音缓存默认共用真实的（只增不改，下载过的词下次直接用）；要隔离就传 audioDir
  if (audioDir) env.WT_AUDIO_DIR = audioDir
  let child
  if (packageDir) {
    // 空 PATH：和老师的电脑一样，没有系统的 Node，只能用包里自带的
    child = spawn(join(packageDir, 'runtime/node-arm64'), [join(packageDir, 'app/server.mjs')], { env: { ...env, PATH: '', WT_NO_OPEN: '1' }, cwd: packageDir, stdio: ['ignore', 'pipe', 'pipe'] })
  } else {
    child = spawn(process.execPath, [vite], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  }
  // 不管脚本是正常结束还是中途出错退出，测试服务都必须跟着结束，不能留在后台
  process.on('exit', () => child.kill())
  let log = ''
  child.stdout.on('data', (d) => (log += d))
  child.stderr.on('data', (d) => (log += d))
  const base = `http://127.0.0.1:${port}`
  for (let i = 0; i < 100; i++) {
    try {
      const res = await fetch(`${base}/api/ping`)
      if (res.ok && (await res.json()).app === 'word-teacher') break
    } catch {
      // 还没起来
    }
    if (child.exitCode !== null) throw new Error(`测试服务启动失败：\n${log}`)
    await new Promise((r) => setTimeout(r, 300))
    if (i === 99) throw new Error(`测试服务 30 秒内没起来：\n${log}`)
  }
  return {
    base,
    dataDir,
    /** 往测试服务里直接塞数据（用和前端一样的接口） */
    async replaceData(data) {
      const res = await fetch(`${base}/api/data/replace`, { method: 'POST', headers: { 'x-wt': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ data }) })
      if (!res.ok) throw new Error(`replace 失败：${await res.text()}`)
    },
    async stop() {
      child.kill()
      await new Promise((r) => setTimeout(r, 300))
      rmSync(dataDir, { recursive: true, force: true })
    },
  }
}

/** 真实数据文件的指纹。测试前后各取一次，必须一模一样。 */
export function realDataFingerprint() {
  const file = join(process.env.WT_REAL_DATA_DIR ?? join(homedir(), '.word-teacher'), 'data.json')
  try {
    return createHash('sha256').update(readFileSync(file)).digest('hex')
  } catch {
    return 'no-file'
  }
}
