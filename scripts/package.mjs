// 打包：npm run package
// 生成两个压缩包（Mac 只做 Apple 芯片版、Windows 64 位），里面自带 Node，老师什么都不用装，解压后双击启动文件即可。
// 整个过程只用文件操作，不需要 Windows 电脑：Windows 版只是把官方的 node.exe 和 .bat 放进文件夹。
//
// 输出和下载缓存放在用户目录下（默认 ~/WordTeacher-release、~/.word-teacher-build-cache），
// 不放在桌面或文档里：这两个文件夹可能被 iCloud 同步，而 Node 有一百多 MB，同步起来又慢又占空间。
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, relative, sep } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import yazl from 'yazl'
import { badLauncherProblem, macLauncher, readme, windowsLauncher } from './launchers.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const NODE_VERSION = process.versions.node // 打进包里的 Node 和现在开发用的是同一个版本
const releaseDir = process.env.WT_RELEASE_DIR ?? join(homedir(), 'WordTeacher-release')
const cacheDir = process.env.WT_BUILD_CACHE ?? join(homedir(), '.word-teacher-build-cache')

function assertOutsideSyncedFolders(dir, label) {
  const home = homedir()
  const synced = [join(home, 'Desktop'), join(home, 'Documents')]
  if (dir.includes('Mobile Documents') || synced.some((s) => dir === s || dir.startsWith(s + sep))) {
    throw new Error(`${label}不能放在桌面、文档或 iCloud 里（${dir}）：这些地方可能被 iCloud 同步，Node 有一百多 MB。请换到用户目录下别的位置。`)
  }
}

const sha256 = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
const log = (...a) => console.log('[package]', ...a)

async function download(url, dest) {
  log('下载', url)
  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`下载失败 ${res.status}：${url}`)
  mkdirSync(join(dest, '..'), { recursive: true })
  await pipeline(Readable.fromWeb(res.body), createWriteStream(dest))
}

/** 下载官方 Node 并用官方公布的 SHA-256 校验。校验不过就删掉，绝不使用。 */
async function fetchNode(name) {
  const base = `https://nodejs.org/dist/v${NODE_VERSION}`
  const sums = await (await fetch(`${base}/SHASUMS256.txt`)).text()
  const line = sums.split('\n').find((l) => l.endsWith(`  ${name}`))
  if (!line) throw new Error(`官方校验码文件里没有 ${name}`)
  const expected = line.split(/\s+/)[0]
  const file = join(cacheDir, NODE_VERSION, name)
  if (!existsSync(file) || sha256(file) !== expected) {
    await download(`${base}/${name}`, file)
    if (sha256(file) !== expected) {
      rmSync(file, { force: true })
      throw new Error(`${name} 的 SHA-256 和官方公布的不一致，已删除。`)
    }
  }
  log('已校验', name, expected.slice(0, 16) + '…')
  return file
}

function extract(tool, args) {
  execFileSync(tool, args, { stdio: 'pipe' })
}

// ---------------- 1. 构建页面和服务 ----------------
log('构建页面（类型检查 + vite build）')
execFileSync(process.execPath, [join(root, 'node_modules/typescript/bin/tsc'), '-b'], { cwd: root, stdio: 'inherit' })
execFileSync(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'build'], { cwd: root, stdio: 'inherit' })

assertOutsideSyncedFolders(releaseDir, '输出目录')
assertOutsideSyncedFolders(cacheDir, '下载缓存目录')
const staging = join(tmpdir(), `wt-package-${process.pid}`)
rmSync(staging, { recursive: true, force: true })
mkdirSync(join(staging, 'app'), { recursive: true })

log('打包服务（esbuild，单个文件，不依赖任何 npm 包）')
await build({
  entryPoints: [join(root, 'server/standalone-entry.ts')],
  outfile: join(staging, 'app/server.mjs'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  legalComments: 'none',
  logLevel: 'warning',
})

// ---------------- 2. 许可证 ----------------
const licenses = ['react', 'react-dom', 'scheduler', 'lucide-react', 'xlsx', 'pdf-lib', '@pdf-lib/fontkit', 'fflate']
  .map((name) => {
    const dir = join(root, 'node_modules', name)
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'))
    const file = readdirSync(dir).find((f) => /^licen[sc]e/i.test(f))
    // 有的包没带许可证文件（比如 @pdf-lib/fontkit，只在 package.json 里写了 MIT）：写明许可证类型和作者，MIT 要求保留的就是这份声明
    const fallback = `${pkg.license} 许可证。作者：${typeof pkg.author === 'string' ? pkg.author : pkg.author?.name ?? '见包的主页'}。（这个包没有附带许可证文件，上面是它在 package.json 里声明的信息。）`
    return `==== ${name} ${pkg.version}（${pkg.license}）====\n\n${file ? readFileSync(join(dir, file), 'utf8').trim() : fallback}\n`
  })
  .join('\n\n')
const fontLicense = `==== 思源黑体 Noto Sans SC、Noto Sans（导出练习单 PDF 用的字体，SIL OFL 1.1）====\n\n${readFileSync(join(root, 'public/fonts/OFL.txt'), 'utf8').trim()}\n`
const thirdParty = `词课堂 使用了下面这些开源软件，它们的许可证原文如下。\nNode.js 的许可证在 runtime 文件夹里（NODE-LICENSE.txt）。\n\n${licenses}\n\n${fontLicense}`

// ---------------- 3. 取 Node ----------------
const tmp = join(staging, 'node-extract')
mkdirSync(tmp, { recursive: true })
const nodeFiles = {}

const winName = `node-v${NODE_VERSION}-win-x64.zip`
const winZip = await fetchNode(winName)
extract('unzip', ['-j', '-o', winZip, `node-v${NODE_VERSION}-win-x64/node.exe`, `node-v${NODE_VERSION}-win-x64/LICENSE`, '-d', join(tmp, 'win')])
nodeFiles.win = { exe: join(tmp, 'win/node.exe'), license: join(tmp, 'win/LICENSE') }

// Mac 只做 Apple 芯片（M 系列）版，不带 Intel 版
{
  const arch = 'arm64'
  const name = `node-v${NODE_VERSION}-darwin-${arch}.tar.gz`
  const tgz = await fetchNode(name)
  mkdirSync(join(tmp, arch), { recursive: true })
  extract('tar', ['-xzf', tgz, '-C', join(tmp, arch), '--strip-components=1', `node-v${NODE_VERSION}-darwin-${arch}/bin/node`, `node-v${NODE_VERSION}-darwin-${arch}/LICENSE`])
  nodeFiles[arch] = { exe: join(tmp, arch, 'bin/node'), license: join(tmp, arch, 'LICENSE') }
}

// ---------------- 4. 组装并压缩 ----------------
const distDir = join(root, 'dist')
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]))
const distFiles = walk(distDir)
const serverFile = join(staging, 'app/server.mjs')
const date = new Date()
const stampText = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
const FIXED_TIME = new Date(date.getFullYear(), date.getMonth(), date.getDate())
const TOP = 'WordClass' // 压缩包里的文件名一律用英文（Windows 资源管理器对压缩包里的中文名处理不一致）

mkdirSync(releaseDir, { recursive: true })
const outputs = []

async function makeZip(zipName, entries) {
  const out = join(releaseDir, zipName)
  rmSync(out, { force: true })
  for (const e of entries) {
    if (/[^\x20-\x7e]/.test(e.path)) throw new Error(`压缩包里的文件名必须是英文：${e.path}`)
  }
  const zip = new yazl.ZipFile()
  for (const e of entries) {
    const opts = { mtime: FIXED_TIME, mode: e.exec ? 0o100755 : 0o100644 }
    if (e.file) zip.addFile(e.file, `${TOP}/${e.path}`, opts)
    else zip.addBuffer(Buffer.from(e.data), `${TOP}/${e.path}`, opts)
  }
  zip.end()
  await pipeline(zip.outputStream, createWriteStream(out))
  outputs.push({ name: zipName, file: out, sha: sha256(out), size: statSync(out).size, count: entries.length })
}

const common = [
  { path: 'app/server.mjs', file: serverFile },
  ...distFiles.map((f) => ({ path: `app/dist/${relative(distDir, f).split(sep).join('/')}`, file: f })),
  { path: 'THIRD-PARTY-LICENSES.txt', data: '﻿' + thirdParty },
]

const mac = {
  launcher: macLauncher(),
  readme: readme('mac', stampText),
}
const win = {
  launcher: windowsLauncher(),
  readme: readme('win', stampText),
}
for (const [kind, text] of [['mac', mac.launcher], ['win', win.launcher]]) {
  const problem = badLauncherProblem(kind, text)
  if (problem) throw new Error(`启动脚本不合格（${kind}）：${problem}`)
}

await makeZip('词课堂-Mac.zip', [
  ...common,
  { path: 'Start-WordClass.command', data: mac.launcher, exec: true },
  { path: 'README.txt', data: mac.readme },
  { path: 'runtime/node-arm64', file: nodeFiles.arm64.exe, exec: true },
  { path: 'runtime/NODE-LICENSE.txt', file: nodeFiles.arm64.license },
])
await makeZip('词课堂-Windows.zip', [
  ...common,
  { path: 'Start-WordClass.bat', data: win.launcher },
  { path: 'README.txt', data: win.readme },
  { path: 'runtime/node.exe', file: nodeFiles.win.exe },
  { path: 'runtime/NODE-LICENSE.txt', file: nodeFiles.win.license },
])

writeFileSync(join(releaseDir, 'SHA256SUMS.txt'), outputs.map((o) => `${o.sha}  ${o.name}`).join('\n') + '\n')
rmSync(staging, { recursive: true, force: true })

log('完成：')
for (const o of outputs) log(`  ${o.file}  ${(o.size / 1048576).toFixed(1)} MB  ${o.count} 个文件  sha256=${o.sha.slice(0, 16)}…`)
log(`Node 版本 v${NODE_VERSION}（官方 SHA-256 已校验）`)
