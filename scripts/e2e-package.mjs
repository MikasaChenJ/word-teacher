// 对着打包产物跑完整的点击验证：npm run e2e:package（先 npm run package）。
// 解压 Mac 包到临时目录，用包里自带的 Node 启动，再把 e2e/walk.mjs 对着它跑一遍。
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const zip = join(process.env.WT_RELEASE_DIR ?? join(homedir(), 'WordTeacher-release'), '词课堂-Mac.zip')
const work = mkdtempSync(join(tmpdir(), 'wt-e2e-pkg-'))
try {
  execFileSync('unzip', ['-q', zip, '-d', work])
  const result = spawnSync(process.execPath, [fileURLToPath(new URL('../e2e/walk.mjs', import.meta.url))], {
    stdio: 'inherit',
    env: { ...process.env, E2E_PACKAGE: join(work, 'WordClass') },
  })
  process.exitCode = result.status ?? 1
} finally {
  rmSync(work, { recursive: true, force: true })
}
