// 启动脚本和说明文件的内容。单独放一个文件，是为了让测试能直接检查它们的格式。

/** Windows：必须是 CRLF 换行、纯 ASCII（含中文会因为代码页而乱码）。中文提示全部由 Node 程序自己输出。 */
export function windowsLauncher() {
  const lines = [
    '@echo off',
    'chcp 65001 >nul',
    'title WordClass',
    'cd /d "%~dp0"',
    '"%~dp0runtime\\node.exe" "%~dp0app\\server.mjs"',
    'set EXITCODE=%ERRORLEVEL%',
    'if not "%EXITCODE%"=="0" (',
    '  echo.',
    '  echo WordClass did not start, or stopped unexpectedly. Please read the messages above.',
    '  echo Press any key to close this window.',
    '  pause >nul',
    ')',
    'exit /b %EXITCODE%',
  ]
  return lines.join('\r\n') + '\r\n'
}

/**
 * Mac：只带 Apple 芯片（M 系列）的 Node。
 * 判断芯片用 sysctl，不用 uname -m：Apple 芯片的 Mac 如果终端是用 Rosetta 打开的，uname -m 会误报成 Intel。
 * sysctl 用绝对路径：它在 /usr/sbin 里，有些环境的 PATH 不含这个目录，写成 sysctl 会找不到，把 Apple 芯片误判成 Intel。
 * WT_SYSCTL 只给自动化测试用（模拟 Intel 的 Mac）。
 */
export function macLauncher() {
  return [
    '#!/bin/bash',
    'cd "$(dirname "$0")" || exit 1',
    'if [ "$("${WT_SYSCTL:-/usr/sbin/sysctl}" -n hw.optional.arm64 2>/dev/null)" != "1" ]; then',
    '  echo "这个版本只能在 Apple 芯片（M1、M2、M3、M4 等）的 Mac 上运行，这台电脑不是。"',
    '  echo "按任意键关闭这个窗口……"',
    '  read -n 1 -s -r',
    '  exit 1',
    'fi',
    'NODE="./runtime/node-arm64"',
    '"$NODE" ./app/server.mjs',
    'code=$?',
    'if [ $code -ne 0 ]; then',
    '  echo',
    '  echo "词课堂没有正常启动，或者意外退出了（原因在上面）。按任意键关闭这个窗口……"',
    '  read -n 1 -s -r',
    'fi',
    'exit $code',
    '',
  ].join('\n')
}

/** 检查启动脚本的格式。返回 null 表示没问题，否则返回问题描述。 */
export function badLauncherProblem(kind, text) {
  if (kind === 'win') {
    if ([...text].some((c) => c.charCodeAt(0) > 127)) return '含有非 ASCII 字符'
    if (/[^\r]\n|^\n/.test(text)) return '有不是 CRLF 的换行'
    if (!text.startsWith('@echo off\r\nchcp 65001')) return '开头应该是 @echo off 和 chcp 65001'
    if (!text.includes('"%~dp0runtime\\node.exe"')) return '没有用引号包住 node.exe 的路径'
    if (!text.includes('"%~dp0app\\server.mjs"')) return '没有用引号包住 server.mjs 的路径'
    return null
  }
  if (text.includes('\r')) return 'Mac 脚本不能有 CRLF'
  if (!text.startsWith('#!/bin/bash\n')) return '缺少 #!/bin/bash'
  if (!text.includes('cd "$(dirname "$0")"')) return '没有切换到脚本所在目录'
  if (!text.includes('"$NODE" ./app/server.mjs')) return '没有用引号包住 Node 路径'
  if (!text.includes('hw.optional.arm64')) return '没有检查是不是 Apple 芯片'
  if (!text.includes('/usr/sbin/sysctl')) return 'sysctl 必须写绝对路径 /usr/sbin/sysctl（PATH 里可能没有它）'
  if (text.includes('uname')) return '不能用 uname 判断芯片（Rosetta 终端里会误报）'
  return null
}

const COMMON = (stamp) => `词课堂（版本日期 ${stamp}）

【怎么用】
1. 把整个 WordClass 文件夹放到一个固定的地方（比如 D 盘、用户文件夹，不要放在压缩包里直接运行）。
2. 双击启动文件：
   - Windows：Start-WordClass.bat
   - Mac：Start-WordClass.command
3. 会弹出一个黑色窗口，然后浏览器自动打开词课堂。没有自动打开的话，在浏览器地址栏输入：
   http://127.0.0.1:5180
4. 上课期间，那个黑色窗口要一直开着。下课后把它关掉，词课堂就退出了。
   （再次双击启动文件就能重新打开；如果已经开着，它只会再打开一次浏览器，不会重复启动。）

【数据放在哪里】
学生、词库、学习进度都保存在这台电脑上，和软件放在哪里无关：
   - Windows：C:\\Users\\你的用户名\\.word-teacher
   - Mac：/Users/你的用户名/.word-teacher
电脑会每天自动备份一份（在上面那个文件夹的 backups 里）。
首页右上角的「备份」可以导出一个备份文件，换电脑时在新电脑上「导入」就行。
更新软件时，用新的 WordClass 文件夹覆盖旧的就行，数据不会丢。

【发音】
单词发音是第一次用到时从网上下载的，下载后会存在电脑上，以后不用联网。
腾讯会议共享屏幕时，请勾选「共享电脑声音」，学生才能听到。

【出问题了怎么办】
- 提示「连不上本机服务」：确认那个黑色窗口还开着；关了就重新双击启动文件。
- 提示端口被占用：说明有别的程序占用了 5180 端口，请先关掉它。
- 其他问题：把数据文件夹里 logs 文件夹下的 server.log 发给提供软件的人。

【只在本机运行】
词课堂只在这台电脑上运行，别的电脑访问不到。除了下载单词发音，它不会连接互联网。
`

const MAC_EXTRA = `
【适用的电脑】
这个版本只能在 Apple 芯片（M1、M2、M3、M4 等）的 Mac 上运行。
不确定的话：点屏幕左上角苹果图标 →「关于本机」，看到「芯片：Apple M……」就可以。

【Mac 第一次打开会被拦住，这是正常的】
Mac 会提示「无法打开……因为无法验证开发者」。处理方法（只需要做一次）：
   方法一：在 Start-WordClass.command 上点右键，选「打开」，再点「打开」。
   方法二：打开「终端」，输入下面这一行（把路径换成你放文件夹的位置，可以把文件夹拖进终端），按回车：
      xattr -dr com.apple.quarantine /你放文件夹的位置/WordClass
`

const WIN_EXTRA = `
【适用的电脑】
Windows 10 / 11，64 位（现在的电脑基本都是）。

【Windows 第一次打开可能会被拦住，这是正常的】
Windows 可能弹出蓝色的「Windows 已保护你的电脑」。点「更多信息」，再点「仍要运行」。
如果弹出防火墙提示，选「取消」或「专用网络」都可以：词课堂只在本机运行，不需要联网访问。
`

export function readme(kind, stamp) {
  const text = COMMON(stamp) + (kind === 'mac' ? MAC_EXTRA : WIN_EXTRA)
  // Windows 的记事本需要 UTF-8 BOM 才不会把中文显示成乱码，并且要 CRLF 换行
  return kind === 'win' ? '\uFEFF' + text.replace(/\n/g, '\r\n') : text
}
