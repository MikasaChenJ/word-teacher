import { describe, expect, it } from 'vitest'
import { pickEnglishVoice } from '../src/audio/voices'
import { undoShortcutLabel } from '../src/lib/platform'

describe('撤销快捷键写法', () => {
  it('Mac 是 ⌘Z，Windows 和其他系统是 Ctrl+Z', () => {
    expect(undoShortcutLabel('MacIntel')).toBe('⌘Z')
    expect(undoShortcutLabel('MacARM')).toBe('⌘Z')
    expect(undoShortcutLabel('Win32')).toBe('Ctrl+Z')
    expect(undoShortcutLabel('Linux x86_64')).toBe('Ctrl+Z')
    expect(undoShortcutLabel('')).toBe('Ctrl+Z')
  })
})

describe('挑英文朗读声音', () => {
  const v = (name: string, lang: string) => ({ name, lang })

  it('优先美式英语', () => {
    const got = pickEnglishVoice([v('Microsoft Huihui', 'zh-CN'), v('Microsoft Hazel', 'en-GB'), v('Microsoft David', 'en-US')])
    expect(got?.name).toBe('Microsoft David')
  })

  it('不同系统的语言代码写法都认：en_US、EN-us', () => {
    expect(pickEnglishVoice([v('A', 'en_US')])?.name).toBe('A')
    expect(pickEnglishVoice([v('B', 'EN-us')])?.name).toBe('B')
  })

  it('没有美式就用别的英语', () => {
    expect(pickEnglishVoice([v('Huihui', 'zh-CN'), v('Hazel', 'en-GB')])?.name).toBe('Hazel')
  })

  it('同是美式时，不优先要联网的 Natural / Online 声音', () => {
    expect(pickEnglishVoice([v('Microsoft Aria Online (Natural)', 'en-US'), v('Microsoft Zira', 'en-US')])?.name).toBe('Microsoft Zira')
    expect(pickEnglishVoice([v('Microsoft Aria Online (Natural)', 'en-US')])?.name).toBe('Microsoft Aria Online (Natural)') // 只有它就用它
  })

  it('一个英文声音都没有（中文版 Windows 可能这样）：返回 undefined，由调用方用默认声音', () => {
    expect(pickEnglishVoice([v('Huihui', 'zh-CN'), v('Yaoyao', 'zh-CN')])).toBeUndefined()
    expect(pickEnglishVoice([])).toBeUndefined()
  })
})
