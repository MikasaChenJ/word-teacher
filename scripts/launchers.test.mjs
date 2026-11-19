import { describe, expect, it } from 'vitest'
import { badLauncherProblem, macLauncher, readme, windowsLauncher } from './launchers.mjs'

describe('Windows 启动脚本', () => {
  const bat = windowsLauncher()
  it('只含 ASCII：含中文会因为系统代码页而乱码，导致命令失效', () => {
    expect([...bat].some((c) => c.charCodeAt(0) > 127)).toBe(false)
  })
  it('每个换行都是 CRLF（单独的 LF 在 cmd 里会让多行命令出怪问题）', () => {
    expect(bat).not.toMatch(/[^\r]\n/)
    expect(bat.split('\r\n').length).toBeGreaterThan(8)
    expect(bat.endsWith('\r\n')).toBe(true)
  })
  it('开头是 @echo off 和 chcp 65001（让 Node 输出的中文能正确显示）', () => {
    expect(bat.startsWith('@echo off\r\nchcp 65001 >nul\r\n')).toBe(true)
  })
  it('所有路径都用引号包住，并且用 %~dp0（脚本所在目录），路径里有空格或中文也能运行', () => {
    expect(bat).toContain('cd /d "%~dp0"')
    expect(bat).toContain('"%~dp0runtime\\node.exe" "%~dp0app\\server.mjs"')
  })
  it('启动失败时停住窗口（让老师看到原因），并把退出码传出去', () => {
    expect(bat).toContain('pause')
    expect(bat).toContain('exit /b %EXITCODE%')
  })
  it('通过格式检查', () => {
    expect(badLauncherProblem('win', bat)).toBeNull()
  })
})

describe('Mac 启动脚本', () => {
  const sh = macLauncher()
  it('以 #!/bin/bash 开头，没有 CRLF', () => {
    expect(sh.startsWith('#!/bin/bash\n')).toBe(true)
    expect(sh).not.toContain('\r')
  })
  it('切换到脚本所在目录（用引号，路径有空格也行），用自带的 Apple 芯片版 Node 启动', () => {
    expect(sh).toContain('cd "$(dirname "$0")"')
    expect(sh).toContain('NODE="./runtime/node-arm64"')
    expect(sh).toContain('"$NODE" ./app/server.mjs')
    expect(sh).not.toContain('node-x64')
  })
  it('不是 Apple 芯片就明确拒绝：用 sysctl 判断，不用 uname（Rosetta 终端里 uname -m 会误报成 Intel）', () => {
    expect(sh).toContain('hw.optional.arm64')
    expect(sh).toContain('/usr/sbin/sysctl') // 绝对路径：PATH 里可能没有 /usr/sbin，找不到 sysctl 会把 Apple 芯片误判成 Intel
    expect(sh).not.toContain('uname')
    expect(sh).toContain('只能在 Apple 芯片')
  })
  it('启动失败时停住窗口，并把退出码传出去', () => {
    expect(sh).toContain('read -n 1 -s -r')
    expect(sh).toContain('exit $code')
  })
  it('通过格式检查', () => {
    expect(badLauncherProblem('mac', sh)).toBeNull()
  })
})

describe('格式检查本身能抓出问题', () => {
  it('Windows：含中文、LF 换行、路径没加引号、缺少 chcp', () => {
    const bat = windowsLauncher()
    expect(badLauncherProblem('win', bat.replace('WordClass', '词课堂'))).toContain('非 ASCII')
    expect(badLauncherProblem('win', bat.replace(/\r\n/g, '\n'))).toContain('CRLF')
    expect(badLauncherProblem('win', bat.replace('"%~dp0runtime\\node.exe"', '%~dp0runtime\\node.exe'))).toContain('node.exe')
    expect(badLauncherProblem('win', bat.replace('chcp 65001 >nul\r\n', ''))).toContain('chcp')
  })
  it('Mac：带 CRLF、缺 shebang、没切目录、Node 路径没加引号', () => {
    const sh = macLauncher()
    expect(badLauncherProblem('mac', sh.replace(/\n/g, '\r\n'))).toContain('CRLF')
    expect(badLauncherProblem('mac', sh.replace('#!/bin/bash\n', ''))).toContain('bash')
    expect(badLauncherProblem('mac', sh.replace('cd "$(dirname "$0")" || exit 1\n', ''))).toContain('目录')
    expect(badLauncherProblem('mac', sh.replace('"$NODE" ./app/server.mjs', '$NODE ./app/server.mjs'))).toContain('引号')
    expect(badLauncherProblem('mac', sh.replace('hw.optional.arm64', 'hw.optional.x'))).toContain('Apple 芯片')
    expect(badLauncherProblem('mac', sh + 'uname -m\n')).toContain('uname')
    expect(badLauncherProblem('mac', sh.replace('/usr/sbin/sysctl', 'sysctl'))).toContain('绝对路径')
  })
})

describe('说明文件', () => {
  it('Windows 版：带 UTF-8 BOM、CRLF（记事本不会乱码），讲清启动文件、端口、数据位置、被拦时怎么办', () => {
    const t = readme('win', '2026-11-19')
    expect(t.startsWith('\uFEFF')).toBe(true)
    expect(t).not.toMatch(/[^\r]\n/)
    for (const s of ['Start-WordClass.bat', '127.0.0.1:5180', 'C:\\Users', '.word-teacher', '更多信息', '仍要运行', 'server.log', '共享电脑声音', '64 位']) expect(t, s).toContain(s)
  })
  it('Mac 版：没有 BOM 和 CRLF，讲清怎么绕过 Mac 的拦截', () => {
    const t = readme('mac', '2026-11-19')
    expect(t.startsWith('\uFEFF')).toBe(false)
    expect(t).not.toContain('\r')
    for (const s of ['Start-WordClass.command', '127.0.0.1:5180', '/Users/', '右键', 'xattr -dr com.apple.quarantine', 'Apple 芯片', '关于本机']) expect(t, s).toContain(s)
  })
})
