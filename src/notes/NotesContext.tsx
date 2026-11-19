import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { DataAction } from '../data/actions'
import { NOTE_MAX } from '../data/types'
import type { Word } from '../lesson/types'

type Ctx = {
  /** 这个学生在当前词库里的笔记：词条 id → 笔记 */
  notes: Record<string, string>
  open: (word: Word) => void
}

const NotesContext = createContext<Ctx | null>(null)

/** 词行上的笔记按钮用它判断有没有笔记、怎么打开面板。没有提供者（预览页）就不显示按钮。 */
export const useNotes = () => useContext(NotesContext)

type ProviderProps = {
  studentId: string
  wordbookId: string | null
  notes: Record<string, string>
  dispatch: (action: DataAction) => unknown
  children: ReactNode
}

/** 给下面的词行提供「写笔记」的能力：点笔记按钮从右边滑出面板，边写边自动保存。 */
export function NotesProvider({ studentId, wordbookId, notes, dispatch, children }: ProviderProps) {
  const [word, setWord] = useState<Word | null>(null)
  const open = useCallback((w: Word) => setWord(w), [])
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
      {word && <NoteSheet key={word.id} word={word} initial={notes[word.id] ?? ''} onSave={save} onClose={() => setWord(null)} />}
    </NotesContext.Provider>
  )
}

const SAVE_DELAY = 500

function NoteSheet({ word, initial, onSave, onClose }: { word: Word; initial: string; onSave: (wordId: string, text: string) => void; onClose: () => void }) {
  const [text, setText] = useState(initial)
  const [saved, setSaved] = useState(initial !== '')
  // 最新内容和"已经保存了什么"放在 ref 里：关闭面板时要把还没来得及保存的内容立刻存掉
  const latest = useRef(initial)
  const persisted = useRef(initial)
  const timer = useRef<number | null>(null)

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

  function change(value: string) {
    setText(value)
    latest.current = value
    setSaved(false)
    if (timer.current !== null) window.clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, SAVE_DELAY)
  }

  return (
    <aside className="note-sheet" role="dialog" aria-label={`${word.word}的笔记`}>
      <header>
        <div>
          <b>{word.word}</b>
          <span>{word.pos ? `${word.pos} ` : ''}{word.meaning}</span>
        </div>
        <button type="button" className="icon-btn" aria-label="关闭笔记" onClick={() => { flush(); onClose() }}>
          <X className="ico" strokeWidth={2.4} />
        </button>
      </header>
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
    </aside>
  )
}
