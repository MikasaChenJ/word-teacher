type VoiceLike = { lang: string; name: string }

/**
 * 从系统的朗读声音里挑一个英文的。优先美式（和有道的美式发音一致），其次别的英语，都没有就返回 undefined。
 * 中文版 Windows 可能一个英文声音都没有，这时仍然会用默认声音念，只是听起来会怪；有道的真人发音不受影响。
 */
export function pickEnglishVoice<T extends VoiceLike>(voices: readonly T[]): T | undefined {
  const lang = (v: T) => v.lang.replace('_', '-').toLowerCase()
  const en = voices.filter((v) => lang(v).startsWith('en'))
  const natural = (v: T) => /natural|neural|online/i.test(v.name) // 这类声音有的要联网，不优先
  return (
    en.find((v) => lang(v) === 'en-us' && !natural(v)) ??
    en.find((v) => lang(v) === 'en-us') ??
    en.find((v) => !natural(v)) ??
    en[0]
  )
}
