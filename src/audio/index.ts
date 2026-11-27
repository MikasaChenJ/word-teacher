// 发音：由本机的 /api/voice 提供（第一次从有道下载并存盘，之后读磁盘），
// 前端把音频解码好放进内存，点击时立刻播放，没有网络等待。
// 来不及的词（还没下载好）先用浏览器朗读顶上，下载在后台继续，下次就是有道的声音。
import { createPreloader } from './preloader'
import { pickEnglishVoice } from './voices'

/** 超过这个时间还没拿到音频，就先用浏览器朗读。磁盘缓存命中时远小于这个时间。 */
const FALLBACK_MS = 250
/** 内存里最多保留的解码后音频数量（每个词约 0.2 MB）。 */
const MAX_BUFFERS = 80

const buffers = new Map<string, AudioBuffer>()
const loading = new Map<string, Promise<AudioBuffer>>()
let ctx: AudioContext | null = null
let source: AudioBufferSourceNode | null = null
let generation = 0
/** 发现本机没有 /api/voice（比如打包后的静态页面）就不再尝试，直接用浏览器朗读。 */
let serverMissing = false

const keyOf = (text: string) => text.trim().toLowerCase()

function getContext(): AudioContext {
  const Ctor = window.AudioContext ?? (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  ctx ??= new Ctor()
  return ctx
}

function remember(key: string, buffer: AudioBuffer) {
  buffers.delete(key)
  buffers.set(key, buffer)
  while (buffers.size > MAX_BUFFERS) {
    const oldest = buffers.keys().next().value
    if (oldest === undefined) break
    buffers.delete(oldest)
  }
}

async function fetchBuffer(key: string): Promise<AudioBuffer> {
  if (serverMissing) throw new Error('no voice server')
  const res = await fetch(`/api/voice?w=${encodeURIComponent(key)}`)
  if (res.status === 404) serverMissing = true
  if (!res.ok) throw new Error(`voice ${res.status}`)
  return getContext().decodeAudioData(await res.arrayBuffer())
}

function loadBuffer(key: string): Promise<AudioBuffer> {
  const hit = buffers.get(key)
  if (hit) return Promise.resolve(hit)
  let pending = loading.get(key)
  if (!pending) {
    pending = fetchBuffer(key)
      .then((buffer) => {
        remember(key, buffer)
        return buffer
      })
      .finally(() => loading.delete(key))
    loading.set(key, pending)
  }
  return pending
}

function playBuffer(buffer: AudioBuffer, rate = 1) {
  const audio = getContext()
  const node = audio.createBufferSource()
  node.buffer = buffer
  node.playbackRate.value = rate
  node.connect(audio.destination)
  node.onended = () => {
    if (source === node) source = null
  }
  source = node
  node.start()
}

function speakWithBrowser(text: string, rate = 1) {
  if (!('speechSynthesis' in window)) return
  const utterance = new SpeechSynthesisUtterance(text)
  utterance.lang = 'en-US'
  utterance.rate = Math.max(0.5, Math.min(1.5, 0.85 * rate))
  // 明确选一个英文声音：Windows 上默认声音可能是中文的，念英文单词会很怪
  const voice = pickEnglishVoice(window.speechSynthesis.getVoices())
  if (voice) utterance.voice = voice
  window.speechSynthesis.speak(utterance)
}

/** 朗读英文短语或例句（直接走浏览器英文语音合成，不写入单词音频缓存）。 */
export function speakSentence(text: string, rate = 1) {
  const clean = text.trim()
  if (!clean) return
  stopVoice()
  speakWithBrowser(clean, rate)
}

export function stopVoice() {
  generation += 1
  if (source) {
    try {
      source.stop()
    } catch {
      // 已经播完
    }
    source = null
  }
  if ('speechSynthesis' in window) window.speechSynthesis.cancel()
}

export function playVoice(text: string, options?: { rate?: number }) {
  const key = keyOf(text)
  if (!key) return
  const rate = options?.rate ?? 1
  stopVoice()
  const mine = generation
  void getContext().resume()

  const hit = buffers.get(key)
  if (hit) {
    remember(key, hit)
    playBuffer(hit, rate)
    return
  }

  let started = false
  const fallback = () => {
    if (started || mine !== generation) return
    started = true
    speakWithBrowser(text.trim(), rate)
  }
  const timer = window.setTimeout(fallback, FALLBACK_MS)
  loadBuffer(key).then(
    (buffer) => {
      window.clearTimeout(timer)
      if (started || mine !== generation) return
      started = true
      playBuffer(buffer, rate)
    },
    () => {
      window.clearTimeout(timer)
      fallback()
    },
  )
}

const preloader = createPreloader({
  load: loadBuffer,
  isLoaded: (key) => buffers.has(key),
  concurrency: 3,
})

/** 提前下载并解码这些词，让上课时点击即响。排在前面的词优先。 */
export function preloadVoices(texts: Iterable<string>) {
  if (serverMissing) return
  preloader.enqueue([...texts].map(keyOf))
}

export type VoiceCacheStats = { files: number; bytes: number; capBytes: number }

export async function voiceCacheStats(): Promise<VoiceCacheStats | null> {
  try {
    const res = await fetch('/api/voice/stats')
    return res.ok ? ((await res.json()) as VoiceCacheStats) : null
  } catch {
    return null
  }
}

export async function clearVoiceCache(): Promise<void> {
  await fetch('/api/voice/clear', { method: 'POST', headers: { 'x-wt': '1' } })
  buffers.clear()
}

/** 判对 / 判错的短提示音，本地合成。 */
export function playMarkTone(correct: boolean) {
  const audio = getContext()
  void audio.resume()
  const osc = audio.createOscillator()
  const gain = audio.createGain()
  osc.type = correct ? 'sine' : 'triangle'
  osc.frequency.value = correct ? 880 : 196
  gain.gain.setValueAtTime(0.07, audio.currentTime)
  gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + (correct ? 0.16 : 0.22))
  osc.connect(gain)
  gain.connect(audio.destination)
  osc.start()
  osc.stop(audio.currentTime + 0.24)
}

// 有些浏览器（Windows 上的 Chrome / Edge）第一次调用 getVoices() 会返回空，要等声音列表加载完；提前触发一次。
if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  window.speechSynthesis.getVoices()
  window.speechSynthesis.addEventListener?.('voiceschanged', () => window.speechSynthesis.getVoices())
}
