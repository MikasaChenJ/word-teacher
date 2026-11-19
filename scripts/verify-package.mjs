// 验证打包产物：npm run verify:package（先 npm run package）。
// 在 Mac 上能做到的：Mac 包完整运行（空环境、带空格和中文的路径；只做 Apple 芯片版）、
//   Windows 包的文件内容和格式（node.exe 是真的、校验码对、脚本格式对）。
// 做不到的：真正运行 Windows 包。这需要一台 Windows 电脑。
import { execFileSync, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, cpSync } from 'node:fs'
import http from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { badLauncherProblem } from './launchers.mjs'

const releaseDir = process.env.WT_RELEASE_DIR ?? join(homedir(), 'WordTeacher-release')
const cacheDir = process.env.WT_BUILD_CACHE ?? join(homedir(), '.word-teacher-build-cache')
const NODE_VERSION = process.versions.node
const results = []
const check = (name, ok, detail = '') => { results.push({ name, ok: Boolean(ok), detail }); console.log(ok ? 'PASS' : 'FAIL', name, detail) }
const sha = (buf) => createHash('sha256').update(buf).digest('hex')
const run = (cmd, args, opts = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts })
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const work = mkdtempSync(join(tmpdir(), 'wt-verify-'))
const cleanups = []

async function freePort() {
  const s = http.createServer()
  await new Promise((r) => s.listen(0, '127.0.0.1', r))
  const port = s.address().port
  await new Promise((r) => s.close(r))
  return port
}
async function ping(port) {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: AbortSignal.timeout(1500) })
    return (await res.json()).app === 'word-teacher'
  } catch {
    return false
  }
}
async function waitUp(port, ms = 8000) {
  for (let t = 0; t < ms; t += 200) {
    if (await ping(port)) return true
    await sleep(200)
  }
  return false
}
/**
 * 启动一个进程，返回 { child, out(), stop() }。
 * 用独立的进程组启动，结束时整组一起杀：通过启动脚本启动时，脚本（bash）下面还有 Node，
 * 只杀 bash 的话 Node 会成为孤儿，一直占着端口和管道。
 */
function launch(cmd, args, env, cwd) {
  const child = spawn(cmd, args, { env, cwd, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  let out = ''
  child.stdout.on('data', (d) => (out += d))
  child.stderr.on('data', (d) => (out += d))
  const killGroup = (signal) => { try { process.kill(-child.pid, signal) } catch { /* 已经退出 */ } }
  const stop = () => new Promise((resolve) => {
    killGroup('SIGTERM')
    const timer = setTimeout(() => { killGroup('SIGKILL'); resolve() }, 3000)
    child.once('close', () => { clearTimeout(timer); resolve() })
    if (child.exitCode !== null) { clearTimeout(timer); resolve() }
  })
  cleanups.push(stop)
  return { child, out: () => out, stop }
}
const waitExit = (child, ms = 8000) => new Promise((resolve) => {
  if (child.exitCode !== null) return resolve(child.exitCode)
  const t = setTimeout(() => resolve(null), ms)
  child.once('exit', (code) => { clearTimeout(t); resolve(code) })
})

// ======================= 压缩包本身 =======================
const macZip = join(releaseDir, '词课堂-Mac.zip')
const winZip = join(releaseDir, '词课堂-Windows.zip')
check('两个压缩包都存在', existsSync(macZip) && existsSync(winZip))
const sums = readFileSync(join(releaseDir, 'SHA256SUMS.txt'), 'utf8')
check('SHA256SUMS.txt 和压缩包一致', sums.includes(`${sha(readFileSync(macZip))}  词课堂-Mac.zip`) && sums.includes(`${sha(readFileSync(winZip))}  词课堂-Windows.zip`))

for (const [label, zip] of [['Mac', macZip], ['Windows', winZip]]) {
  const names = run('zipinfo', ['-1', zip]).trim().split('\n')
  check(`${label} 包：压缩包里的文件名全是英文（Windows 资源管理器对中文名处理不一致）`, names.every((n) => /^[\x20-\x7e]+$/.test(n)), names.find((n) => /[^\x20-\x7e]/.test(n)) ?? '')
  check(`${label} 包：所有文件都在 WordClass/ 一个文件夹里`, names.every((n) => n.startsWith('WordClass/')))
  check(`${label} 包：没有 node_modules、源码、测试`, !names.some((n) => /node_modules|\/src\/|\.test\.|\.ts$/.test(n)))
}

const macDir = join(work, 'mac')
const winDir = join(work, 'win')
mkdirSync(macDir)
mkdirSync(winDir)
run('unzip', ['-q', macZip, '-d', macDir])
run('unzip', ['-q', winZip, '-d', winDir])
const mac = join(macDir, 'WordClass')
const win = join(winDir, 'WordClass')

// ======================= Windows 包（只能检查内容，不能运行） =======================
const bat = readFileSync(join(win, 'Start-WordClass.bat'), 'utf8')
check('Windows：启动脚本格式合格（纯 ASCII、CRLF、路径加引号、chcp 65001）', badLauncherProblem('win', bat) === null, badLauncherProblem('win', bat) ?? '')
const exe = readFileSync(join(win, 'runtime/node.exe'))
check('Windows：node.exe 是真正的 Windows 可执行文件（MZ 头 + PE 头），大小正常', exe.subarray(0, 2).toString() === 'MZ' && exe.readUInt32LE(exe.readUInt32LE(0x3c)) === 0x00004550 && exe.length > 50 * 1024 * 1024, `${(exe.length / 1048576).toFixed(0)} MB`)
const machine = exe.readUInt16LE(exe.readUInt32LE(0x3c) + 4)
check('Windows：node.exe 是 64 位 x64 版本', machine === 0x8664, `0x${machine.toString(16)}`)
const officialWinZip = join(cacheDir, NODE_VERSION, `node-v${NODE_VERSION}-win-x64.zip`)
const officialExe = run('unzip', ['-p', officialWinZip, `node-v${NODE_VERSION}-win-x64/node.exe`], { encoding: 'buffer', maxBuffer: 400 * 1024 * 1024 })
check('Windows：包里的 node.exe 和官方压缩包里的一模一样（逐字节）', sha(exe) === sha(officialExe), sha(exe).slice(0, 16))
const winReadme = readFileSync(join(win, 'README.txt'))
check('Windows：说明文件有 UTF-8 BOM 和 CRLF（记事本不会乱码）', winReadme[0] === 0xef && winReadme[1] === 0xbb && winReadme[2] === 0xbf && !/[^\r]\n/.test(winReadme.toString('utf8')))
check('Windows 包里没有 Mac 的东西', !existsSync(join(win, 'Start-WordClass.command')) && !existsSync(join(win, 'runtime/node-arm64')))

// ======================= 两个包共用的内容 =======================
const server = readFileSync(join(mac, 'app/server.mjs'))
check('两个包里的服务程序、页面完全相同', sha(server) === sha(readFileSync(join(win, 'app/server.mjs'))) && sha(readFileSync(join(mac, 'app/dist/index.html'))) === sha(readFileSync(join(win, 'app/dist/index.html'))))
const leaks = [server.toString('utf8'), ...readdirSync(join(mac, 'app/dist/assets')).map((f) => readFileSync(join(mac, 'app/dist/assets', f), 'utf8'))].filter((t) => t.includes('/Users/') || t.includes('node_modules/'))
check('服务程序和页面里没有写死这台电脑的路径（用户名、node_modules）', leaks.length === 0)
check('服务程序没有依赖任何 npm 包（只 import node: 内置模块）', !/^import .* from ['"](?!node:)[^.'"]/m.test(server.toString('utf8')))
check('包里带了第三方许可证和 Node 的许可证', existsSync(join(mac, 'THIRD-PARTY-LICENSES.txt')) && existsSync(join(mac, 'runtime/NODE-LICENSE.txt')) && existsSync(join(win, 'runtime/NODE-LICENSE.txt')))

// ======================= Mac 包：权限与签名 =======================
const mode = (p) => statSync(p).mode & 0o777
check('Mac：启动脚本和 Node 都有可执行权限', ['Start-WordClass.command', 'runtime/node-arm64'].every((f) => mode(join(mac, f)) & 0o100), ['Start-WordClass.command', 'runtime/node-arm64'].map((f) => mode(join(mac, f)).toString(8)).join(' '))
check('Mac：启动脚本格式合格', badLauncherProblem('mac', readFileSync(join(mac, 'Start-WordClass.command'), 'utf8')) === null)
const kind = (f) => run('file', ['-b', join(mac, f)]).trim()
check('Mac：node-arm64 是 Apple 芯片版，包里没有 Intel 版', kind('runtime/node-arm64').includes('arm64') && !existsSync(join(mac, 'runtime/node-x64')), kind('runtime/node-arm64').slice(0, 40))
for (const arch of ['arm64']) {
  const official = join(cacheDir, NODE_VERSION, `node-v${NODE_VERSION}-darwin-${arch}.tar.gz`)
  const officialBin = run('tar', ['-xzOf', official, `node-v${NODE_VERSION}-darwin-${arch}/bin/node`], { encoding: 'buffer', maxBuffer: 400 * 1024 * 1024 })
  check(`Mac：node-${arch} 和官方压缩包里的一模一样（逐字节）`, sha(readFileSync(join(mac, `runtime/node-${arch}`))) === sha(officialBin))
  let sig = ''
  try { sig = run('codesign', ['--verify', '--strict', join(mac, `runtime/node-${arch}`)]) + 'ok' } catch (e) { sig = String(e.stderr || e.message) }
  check(`Mac：node-${arch} 的官方签名有效（所以 Mac 的安全检查不会拦它）`, sig === 'ok', sig.slice(0, 80))
}

// ======================= Mac 包：真正运行 =======================
// 空环境：没有 PATH、没有这台电脑的 Node，HOME 指向临时目录。能跑起来，说明完全靠包里自带的 Node。
const fakeHome = join(work, 'home')
mkdirSync(fakeHome)
const sysNode = (() => { try { return run('/bin/sh', ['-c', 'PATH=/usr/bin:/bin command -v node || true']).trim() } catch { return '' } })()
check('测试前提：系统 PATH（/usr/bin:/bin）里没有 Node，所以下面的运行必须依赖包里自带的', sysNode === '', sysNode)

function envFor(port, dataDir, extra = {}) {
  return { HOME: fakeHome, PATH: '', WT_PORT: String(port), WT_DATA_DIR: dataDir, WT_AUDIO_DIR: join(dataDir, 'audio'), WT_NO_OPEN: '1', ...extra }
}

async function exerciseServer(label, port, dataDir) {
  check(`${label}：启动后 ping 通`, await ping(port))
  const index = await fetch(`http://127.0.0.1:${port}/`)
  const html = await index.text()
  check(`${label}：页面能打开，并带安全策略头`, index.ok && html.includes('<title>词课堂</title>') && (index.headers.get('content-security-policy') ?? '').includes("default-src 'self'"))
  const script = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1]
  const asset = await fetch(`http://127.0.0.1:${port}${script}`)
  check(`${label}：页面脚本能加载`, asset.ok && (asset.headers.get('content-type') ?? '').includes('javascript'))
  const empty = await (await fetch(`http://127.0.0.1:${port}/api/data`)).json()
  check(`${label}：数据接口：一开始没有数据文件`, empty.exists === false)
  const act = await fetch(`http://127.0.0.1:${port}/api/data/action`, { method: 'POST', headers: { 'x-wt': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ action: { type: 'add-student', id: 'S1', name: '验证学生', note: '', wordbookId: null, now: 1 } }) })
  const after = await (await fetch(`http://127.0.0.1:${port}/api/data`)).json()
  check(`${label}：数据接口：保存学生，读回来，并写成了数据目录下的文件`, act.ok && after.data.students[0]?.name === '验证学生' && existsSync(join(dataDir, 'data.json')))
  const voice = await fetch(`http://127.0.0.1:${port}/api/voice?w=hello`)
  const bytes = Buffer.from(await voice.arrayBuffer())
  check(`${label}：发音接口：从网上下载并缓存（需要联网）`, voice.ok && bytes.length > 1000 && existsSync(join(dataDir, 'audio')), `${bytes.length}B`)
  check(`${label}：数据目录下有日志文件`, existsSync(join(dataDir, 'logs', 'server.log')))
}

// 1) Apple 芯片版：从带空格和中文的路径，空环境，直接用包里的 Node
{
  const odd = join(work, '词课堂 测试 目录')
  mkdirSync(odd)
  cpSync(mac, join(odd, 'WordClass'), { recursive: true })
  const dir = join(odd, 'WordClass')
  const port = await freePort()
  const dataDir = join(work, 'data-arm64')
  const p = launch(join(dir, 'runtime/node-arm64'), [join(dir, 'app/server.mjs')], envFor(port, dataDir), dir)
  check('Mac arm64：空环境 + 带空格和中文的路径，能启动', await waitUp(port), p.out().slice(-200))
  await exerciseServer('Mac arm64', port, dataDir)
  check('Mac arm64：启动横幅是中文，写明了地址和数据位置', p.out().includes('词课堂 已启动') && p.out().includes(`http://127.0.0.1:${port}`) && p.out().includes(dataDir))
  await p.stop()
  check('Mac arm64：收到退出信号后正常退出，日志有记录', !(await ping(port)) && readFileSync(join(dataDir, 'logs/server.log'), 'utf8').includes('词课堂退出'))
}

// 2) 通过启动脚本运行（系统 PATH 里没有 node）
{
  const port = await freePort()
  const dataDir = join(work, 'data-script')
  const p = launch('/bin/bash', [join(mac, 'Start-WordClass.command')], envFor(port, dataDir, { PATH: '/usr/bin:/bin' }), work)
  check('Mac 启动脚本：从别的目录运行也能找到自己的文件夹，用自带的 Node 启动', await waitUp(port), p.out().slice(-200))
  // 再双击一次：不会启动第二个，直接成功退出
  const second = launch('/bin/bash', [join(mac, 'Start-WordClass.command')], envFor(port, dataDir, { PATH: '/usr/bin:/bin' }), work)
  const code2 = await waitExit(second.child)
  check('Mac 启动脚本：已经在运行时再启动一次：不会启动第二个，成功退出', code2 === 0 && second.out().includes('已经在运行'), `code=${code2} ${second.out().slice(-100)}`)
  check('Mac 启动脚本：第一个服务还好好的', await ping(port))
  await p.stop()
}

// 3) 端口被别的程序占了：启动脚本要明确报错并以非 0 退出（不换端口）
{
  const other = http.createServer((_q, res) => res.end('hello from another app'))
  await new Promise((r) => other.listen(0, '127.0.0.1', r))
  const port = other.address().port
  const p = launch('/bin/bash', [join(mac, 'Start-WordClass.command')], envFor(port, join(work, 'data-busy'), { PATH: '/usr/bin:/bin' }), work)
  const code = await waitExit(p.child)
  check('端口被别的程序占用：启动脚本非 0 退出，中文说明原因', code !== 0 && code !== null && p.out().includes('被别的程序占用'), `code=${code}`)
  other.close()
}

// 4) 芯片判断：用假的 sysctl / uname 模拟两种情况（命令放在 PATH 最前面，脚本会先找到它们）
function fakeScript(name, body) {
  const file = join(mkdtempSync(join(work, 'fake-')), name)
  writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 })
  return file
}
{
  // 极端环境：PATH 里连 /usr/sbin 都没有（sysctl 就在那里）。必须照常启动，不能把 Apple 芯片误判成 Intel
  const port = await freePort()
  const dataDir = join(work, 'data-nosbin')
  const p = launch('/bin/bash', [join(mac, 'Start-WordClass.command')], envFor(port, dataDir, { PATH: '/usr/bin:/bin' }), work)
  check('PATH 里没有 /usr/sbin 也不会把 Apple 芯片误判成 Intel，照常启动', await waitUp(port), p.out().slice(-160))
  await p.stop()
}
{
  // Intel 的 Mac：sysctl 返回 0。必须拒绝，说清楚原因，非 0 退出，不能没反应
  const port = await freePort()
  const p = launch('/bin/bash', [join(mac, 'Start-WordClass.command')], envFor(port, join(work, 'data-intel'), { WT_SYSCTL: fakeScript('sysctl', 'echo 0') }), work)
  const code = await waitExit(p.child)
  check('Intel 的 Mac：明确提示只支持 Apple 芯片，非 0 退出，不启动服务', code === 1 && p.out().includes('只能在 Apple 芯片') && !(await ping(port)), `code=${code}`)
}
{
  // 连 sysctl 都不存在（异常环境）：同样明确拒绝，不能没反应
  const port = await freePort()
  const p = launch('/bin/bash', [join(mac, 'Start-WordClass.command')], envFor(port, join(work, 'data-nosysctl'), { WT_SYSCTL: '/nonexistent/sysctl' }), work)
  const code = await waitExit(p.child)
  check('找不到 sysctl（异常环境）：明确拒绝并非 0 退出，不会卡住', code === 1 && p.out().includes('只能在 Apple 芯片'), `code=${code}`)
}
{
  // Apple 芯片的 Mac，但终端是用 Rosetta 打开的：uname -m 会说 x86_64，但芯片检查仍然通过。不能被误拒
  const port = await freePort()
  const dataDir = join(work, 'data-rosetta-shell')
  const uname = fakeScript('uname', 'echo x86_64')
  const p = launch('/bin/bash', [join(mac, 'Start-WordClass.command')], envFor(port, dataDir, { PATH: `${join(uname, '..')}:/usr/bin:/bin` }), work)
  check('Apple 芯片 + Rosetta 打开的终端（uname 说 x86_64）：不会被误拒，照常启动', await waitUp(port), p.out().slice(-160))
  await p.stop()
}

// ======================= 收尾 =======================
for (const stop of cleanups) await stop()
rmSync(work, { recursive: true, force: true })
const failed = results.filter((r) => !r.ok)
console.log(`\n共 ${results.length} 项，通过 ${results.length - failed.length}，失败 ${failed.length}`)
for (const f of failed) console.log('  ✗', f.name, f.detail)
process.exit(failed.length ? 1 : 0)
