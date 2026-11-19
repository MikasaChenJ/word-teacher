import { spawn } from 'node:child_process'

/** 各系统打开默认浏览器的命令。写成纯函数，Windows 那一支也能在 Mac 上测试。 */
export function browserCommand(url: string, platform: string = process.platform): { command: string; args: string[] } {
  if (platform === 'win32') return { command: 'cmd', args: ['/c', 'start', '', url] }
  if (platform === 'darwin') return { command: 'open', args: [url] }
  return { command: 'xdg-open', args: [url] }
}

/** 打开浏览器。失败也不要紧：服务照常运行，用户自己输地址就行。 */
export function openBrowser(url: string): void {
  try {
    const { command, args } = browserCommand(url)
    const child = spawn(command, args, { stdio: 'ignore', detached: true, windowsHide: true })
    child.on('error', () => {})
    child.unref()
  } catch {
    // 忽略
  }
}
