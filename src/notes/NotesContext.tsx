import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, Plus, RefreshCw, Volume2, X } from 'lucide-react'
import { playVoice, speakSentence } from '../audio'
import type { DataAction } from '../data/actions'
import { NOTE_MAX } from '../data/types'
import { lookupDict } from '../dict/client'
import { appendToNote, type DictEntry } from '../dict/types'
import type { Word } from '../lesson/types'

export type SheetTab = 'note' | 'dict'

type Ctx = {
  /** 这个学生在当前词库里的笔记：词条 id → 笔记 */
  notes: Record<string, string>
  open: (word: Word, tab?: SheetTab) => void
}

const NotesContext = createContext<Ctx | null>(null)

/** 词行上的详细释义与笔记按钮用它判断有没有笔记、怎么打开面板。没有提供者（预览页）就不显示按钮。 */
export const useNotes = () => useContext(NotesContext)

type ProviderProps = {
  studentId: string
  wordbookId: string | null
  notes: Record<string, string>
  dispatch: (action: DataAction) => unknown
  children: ReactNode
}

/** 给下面的词行提供「详细释义」与「写笔记」的能力：右侧滑出面板，支持双标签快速切换与一键导入释义到笔记。 */
export function NotesProvider({ studentId, wordbookId, notes, dispatch, children }: ProviderProps) {
  const [sheet, setSheet] = useState<{ word: Word; tab: SheetTab } | null>(null)
  const open = useCallback((word: Word, tab: SheetTab = 'note') => setSheet({ word, tab }), [])
  const value = useMemo<Ctx | null>(() => (wordbookId ? { notes, open } : null), [notes, open, wordbookId])
  const save = useCallback(
    (wordId: string, text: string) => {
      if (wordbookId) dispatch({ type: 'set-note', studentId, wordbookId, wordId, text })
    },
    [dispatch, studentId, wordbookId],
  )
  return (
    <NotesContext.Provider value={value}>
      {children}
      {sheet && (
        <WordSheet
          key={sheet.word.id}
          word={sheet.word}
          tab={sheet.tab}
          onTabChange={(tab) => setSheet((cur) => (cur ? { ...cur, tab } : null))}
          initial={notes[sheet.word.id] ?? ''}
          onSave={save}
          onClose={() => setSheet(null)}
        />
      )}
    </NotesContext.Provider>
  )
}

const SAVE_DELAY = 500

type DictGroup = {
  title: string
  items: { key: string; line: string; badge?: string; primary: string; secondary?: string; speakText?: string }[]
}

function buildDictGroups(entry: DictEntry): DictGroup[] {
  const groups: DictGroup[] = []
  if (entry.trs.length > 0) {
    groups.push({
      title: '有道释义',
      items: entry.trs.map((s, i) => ({
        key: `tr-${i}`,
        line: s.pos ? `${s.pos} ${s.tran}` : s.tran,
        badge: s.pos || undefined,
        primary: s.tran,
      })),
    })
  }
  if (entry.relWords && entry.relWords.length > 0) {
    groups.push({
      title: '词性变化（同根词）',
      items: entry.relWords.map((r, i) => ({
        key: `rel-${i}`,
        line: r.pos ? `${r.pos} ${r.word}：${r.tran}` : `${r.word}：${r.tran}`,
        badge: r.pos || undefined,
        primary: r.word,
        secondary: r.tran,
      })),
    })
  }
  if (entry.wfs && entry.wfs.length > 0) {
    const summary = entry.wfs.map((w) => `${w.name} ${w.value}`).join(' · ')
    groups.push({
      title: '词形变化',
      items: [{ key: 'wf-0', line: summary, primary: summary }],
    })
  }
  if (entry.phrases && entry.phrases.length > 0) {
    groups.push({
      title: '常用短语',
      items: entry.phrases.map((p, i) => ({
        key: `phr-${i}`,
        line: `${p.headword}：${p.tran}`,
        primary: p.headword,
        secondary: p.tran,
        speakText: p.headword,
      })),
    })
  }
  if (entry.examples && entry.examples.length > 0) {
    groups.push({
      title: '双语例句',
      items: entry.examples.map((ex, i) => ({
        key: `ex-${i}`,
        line: `${ex.en}（${ex.zh}）`,
        primary: ex.en,
        secondary: ex.zh,
        speakText: ex.en,
      })),
    })
  }
  return groups
}

function WordSheet({
  word, tab, onTabChange, initial, onSave, onClose,
}: {
  word: Word
  tab: SheetTab
  onTabChange: (tab: SheetTab) => void
  initial: string
  onSave: (wordId: string, text: string) => void
  onClose: () => void
}) {
  const [text, setText] = useState(initial)
  const [saved, setSaved] = useState(initial !== '')
  // 最新内容和"已经保存了什么"放在 ref 里：关闭面板或切标签时要把还没来得及保存的内容立刻存掉
  const latest = useRef(initial)
  const persisted = useRef(initial)
  const timer = useRef<number | null>(null)

  const [dictState, setDictState] = useState<
    | { status: 'idle' }
    | { status: 'loading' }
    | { status: 'ready'; entry: DictEntry | null }
    | { status: 'error'; message: string }
  >({ status: 'idle' })
  const [retryTick, setRetryTick] = useState(0)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [importNotice, setImportNotice] = useState<string | null>(null)

  const flush = useCallback(() => {
    if (timer.current !== null) {
      window.clearTimeout(timer.current)
      timer.current = null
    }
    if (latest.current !== persisted.current) {
      persisted.current = latest.current
      onSave(word.id, latest.current)
      setSaved(true)
    }
  }, [onSave, word.id])

  useEffect(() => () => {
    // 面板被关掉（包括整页切走）时保存
    if (timer.current !== null) window.clearTimeout(timer.current)
    if (latest.current !== persisted.current) onSave(word.id, latest.current)
  }, [onSave, word.id])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        flush()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [flush, onClose])

  // 切到「详细释义」时按需查询有道词典
  useEffect(() => {
    if (tab !== 'dict' || dictState.status === 'ready') return
    const controller = new AbortController()
    setDictState({ status: 'loading' })
    lookupDict(word.word, controller.signal).then(
      (entry) => setDictState({ status: 'ready', entry }),
      (error: unknown) => {
        if (controller.signal.aborted) return
        setDictState({ status: 'error', message: error instanceof Error ? error.message : '有道词典查询失败' })
      },
    )
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, word.word, retryTick])

  function change(value: string) {
    setText(value)
    latest.current = value
    setSaved(false)
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, SAVE_DELAY)
  }

  function switchTab(next: SheetTab) {
    if (next === tab) return
    flush()
    setImportNotice(null)
    onTabChange(next)
  }

  const existingLines = useMemo(
    () => new Set(text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)),
    [text],
  )
  const groups = useMemo(
    () => (dictState.status === 'ready' && dictState.entry ? buildDictGroups(dictState.entry) : []),
    [dictState],
  )
  const allItems = useMemo(() => groups.flatMap((g) => g.items), [groups])

  function importLines(lines: string[]) {
    const res = appendToNote(latest.current, lines, NOTE_MAX)
    if (res.text !== latest.current) {
      if (timer.current !== null) {
        window.clearTimeout(timer.current)
        timer.current = null
      }
      setText(res.text)
      latest.current = res.text
      persisted.current = res.text
      onSave(word.id, res.text)
      setSaved(true)
    }
    if (res.truncated) {
      setImportNotice(res.added > 0 ? `已导入 ${res.added} 条（已达字数上限）` : '笔记已达字数上限')
    } else if (res.added > 0) {
      setImportNotice(`已导入 ${res.added} 条到笔记`)
    } else {
      setImportNotice('已导入（笔记中已包含所选内容）')
    }
  }

  function importSelected() {
    const lines = allItems.filter((item) => selected.has(item.key)).map((item) => item.line)
    if (lines.length === 0) return
    importLines(lines)
    setSelected(new Set())
  }

  function toggleSelect(key: string) {
    setImportNotice(null)
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const hasNote = text.trim() !== ''

  return (
    <aside className="note-sheet" role="dialog" aria-label={tab === 'dict' ? `${word.word}的详细释义` : `${word.word}的笔记`}>
      <header>
        <div>
          <div className="sheet-word-row">
            <b>{word.word}</b>
            <button type="button" className="icon-btn sheet-voice-btn" aria-label="播放发音" title="播放发音" onClick={() => playVoice(word.word)}>
              <Volume2 className="ico" strokeWidth={2.2} />
            </button>
            <button type="button" className="sheet-slow-btn" title="0.75 倍慢速跟读" onClick={() => playVoice(word.word, { rate: 0.75 })}>
              慢速
            </button>
          </div>
          <span>{word.pos ? `${word.pos} ` : ''}{word.meaning}</span>
        </div>
        <button type="button" className="icon-btn" aria-label={tab === 'dict' ? '关闭详细释义' : '关闭笔记'} onClick={() => { flush(); onClose() }}>
          <X className="ico" strokeWidth={2.4} />
        </button>
      </header>

      <div className="sheet-tabs" role="tablist" aria-label="切换详细释义或笔记">
        <button type="button" role="tab" aria-selected={tab === 'dict'} className={`sheet-tab${tab === 'dict' ? ' is-active' : ''}`} onClick={() => switchTab('dict')}>
          详细释义
        </button>
        <button type="button" role="tab" aria-selected={tab === 'note'} className={`sheet-tab${tab === 'note' ? ' is-active' : ''}${hasNote ? ' has-dot' : ''}`} onClick={() => switchTab('note')}>
          笔记
        </button>
      </div>

      {tab === 'note' ? (
        <>
          <textarea
            autoFocus
            value={text}
            maxLength={NOTE_MAX}
            placeholder="用法、搭配、易错点……"
            aria-label="笔记内容"
            onChange={(e) => change(e.target.value)}
          />
          <footer>
            <span className="num">{text.length} / {NOTE_MAX}</span>
            <span className={saved ? 'is-saved' : ''}>{text === '' && saved ? '已清空' : saved ? '已保存' : '正在输入……'}</span>
          </footer>
        </>
      ) : (
        <>
          <div className="dict-body">
            {dictState.status === 'loading' && <p className="dict-status">正在查询有道词典……</p>}
            {dictState.status === 'error' && (
              <div className="dict-status is-error">
                <p>{dictState.message}（请检查网络连接）</p>
                <button type="button" className="btn-pill btn-white dict-retry" onClick={() => setRetryTick((t) => t + 1)}>
                  <RefreshCw className="ico" aria-hidden="true" />重试
                </button>
              </div>
            )}
            {dictState.status === 'ready' && !dictState.entry && (
              <p className="dict-status">有道词典暂未收录「{word.word}」的详细释义。</p>
            )}
            {dictState.status === 'ready' && dictState.entry && (
              <>
                {(dictState.entry.ukPhone || dictState.entry.usPhone) && (
                  <div className="dict-phones num">
                    {dictState.entry.ukPhone && <span>英 /{dictState.entry.ukPhone}/</span>}
                    {dictState.entry.usPhone && <span>美 /{dictState.entry.usPhone}/</span>}
                  </div>
                )}
                {groups.map((group) => (
                  <section className="dict-group" key={group.title}>
                    <h3>{group.title}</h3>
                    <ul>
                      {group.items.map((item) => {
                        const imported = existingLines.has(item.line)
                        const checked = selected.has(item.key)
                        return (
                          <li key={item.key} className={`dict-item${checked ? ' is-checked' : ''}${imported ? ' is-imported' : ''}`}>
                            <label className="dict-item-main">
                              <input type="checkbox" checked={checked} onChange={() => toggleSelect(item.key)} />
                              <span className="dict-item-text">
                                {item.badge && <small className="dict-pos">{item.badge}</small>}
                                <b>{item.primary}</b>
                                {item.secondary && <span className="dict-sub">{item.secondary}</span>}
                              </span>
                            </label>
                            {item.speakText && (
                              <button
                                type="button"
                                className="dict-speak-btn"
                                aria-label={`朗读：${item.speakText}`}
                                title="朗读"
                                onClick={() => speakSentence(item.speakText!)}
                              >
                                <Volume2 className="ico" strokeWidth={2.2} />
                              </button>
                            )}
                            <button
                              type="button"
                              className={`dict-add-btn${imported ? ' is-done' : ''}`}
                              aria-label={imported ? '已导入到笔记' : `导入到笔记：${item.primary}`}
                              title={imported ? '已导入到笔记' : '一键导入到笔记'}
                              disabled={imported}
                              onClick={() => importLines([item.line])}
                            >
                              {imported ? <Check className="ico" strokeWidth={2.8} /> : <Plus className="ico" strokeWidth={2.6} />}
                            </button>
                          </li>
                        )
                      })}
                    </ul>
                  </section>
                ))}
              </>
            )}
          </div>
          <footer className="dict-footer">
            <span className={importNotice ? 'is-saved' : ''}>
              {importNotice ?? (selected.size > 0 ? `已选 ${selected.size} 条` : '勾选或点 + 导入到笔记')}
            </span>
            <button type="button" className="btn-pill btn-green dict-import-btn" disabled={selected.size === 0} onClick={importSelected}>
              导入到笔记
            </button>
          </footer>
        </>
      )}
    </aside>
  )
}
