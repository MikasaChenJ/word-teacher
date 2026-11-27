import { useMemo, useState } from 'react'
import { Pencil, Search, Volume2 } from 'lucide-react'
import { playVoice } from '../audio'
import { Dialog } from '../components/Dialog'
import type { DataAction } from '../data/actions'
import { wordbookUnits } from '../data/progress'
import type { Wordbook } from '../data/types'
import type { Word } from '../lesson/types'

type Props = {
  book: Wordbook
  dispatch: (action: DataAction) => Promise<boolean>
  onToast?: (message: string) => void
  onClose: () => void
}

const PAGE_LIMIT = 80

export function WordbookDialog({ book, dispatch, onToast, onClose }: Props) {
  const [query, setQuery] = useState('')
  const [unit, setUnit] = useState('')
  const [limit, setLimit] = useState(PAGE_LIMIT)
  const [editing, setEditing] = useState<Word | null>(null)
  const [pos, setPos] = useState('')
  const [phonetic, setPhonetic] = useState('')
  const [meaning, setMeaning] = useState('')
  const [saving, setSaving] = useState(false)

  const units = useMemo(() => wordbookUnits(book), [book])
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return book.words.filter((w) => {
      if (unit && w.unit !== unit && !(w.units?.includes(unit))) return false
      if (!q) return true
      return w.word.toLowerCase().includes(q) || w.meaning.toLowerCase().includes(q)
    })
  }, [book.words, query, unit])

  function startEdit(word: Word) {
    setEditing(word)
    setPos(word.pos)
    setPhonetic(word.phonetic)
    setMeaning(word.meaning)
  }

  async function saveEdit() {
    if (!editing || !meaning.trim() || saving) return
    setSaving(true)
    const ok = await dispatch({
      type: 'update-word',
      wordbookId: book.id,
      wordId: editing.id,
      patch: { pos, phonetic, meaning },
    })
    setSaving(false)
    if (ok) {
      setEditing(null)
      onToast?.('词条已更新')
    }
  }

  return (
    <Dialog title={`${book.name}（${book.words.length} 词）`} wide onClose={onClose}>
      <div className="wb-toolbar">
        <label className="wb-search">
          <Search className="ico" aria-hidden="true" />
          <input
            className="input"
            type="search"
            aria-label="搜索词条"
            placeholder="搜索英文或中文释义"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setLimit(PAGE_LIMIT) }}
          />
        </label>
        {units.length > 1 && (
          <select className="input wb-unit" aria-label="按单元筛选" value={unit} onChange={(e) => { setUnit(e.target.value); setLimit(PAGE_LIMIT) }}>
            <option value="">全部单元</option>
            {units.map((u) => <option key={u} value={u}>Unit {u}</option>)}
          </select>
        )}
      </div>

      {editing && (
        <div className="wb-editor">
          <div className="wb-editor-head">
            <b>编辑：{editing.word}</b>
            <small className="muted">修改释义或音标不会影响学生已有进度</small>
          </div>
          <div className="wb-editor-grid">
            <label><span>词性</span><input className="input" value={pos} placeholder="如 n. / adj." onChange={(e) => setPos(e.target.value)} /></label>
            <label><span>音标</span><input className="input" value={phonetic} placeholder="如 /rʌf/" onChange={(e) => setPhonetic(e.target.value)} /></label>
          </div>
          <label className="wb-editor-meaning"><span>中文释义</span><input className="input" value={meaning} onChange={(e) => setMeaning(e.target.value)} /></label>
          <div className="wb-editor-actions">
            <button type="button" className="btn-pill btn-white" disabled={saving} onClick={() => setEditing(null)}>取消</button>
            <button type="button" className="btn-pill btn-green" disabled={saving || !meaning.trim()} onClick={() => void saveEdit()}>{saving ? '保存中…' : '保存修改'}</button>
          </div>
        </div>
      )}

      <p className="wb-count num muted">共匹配 {filtered.length} 个词条</p>
      <ul className="wb-list">
        {filtered.slice(0, limit).map((w) => (
          <li key={w.id} className="wb-row">
            <button type="button" className="wb-play" aria-label={`播放 ${w.word}`} title="播放发音" onClick={() => playVoice(w.word)}>
              <Volume2 className="ico" strokeWidth={2.2} />
            </button>
            <div className="wb-main">
              <div>
                <b>{w.word}</b>
                {w.phonetic && <span className="wb-ph">{w.phonetic}</span>}
                {w.unit && <small className="wb-unit-tag num">U{w.unit}</small>}
              </div>
              <p>{w.pos && <small>{w.pos} </small>}{w.meaning}</p>
            </div>
            <button type="button" className="icon-btn" aria-label={`编辑 ${w.word}`} title="编辑释义或音标" onClick={() => startEdit(w)}>
              <Pencil className="ico" strokeWidth={2.1} />
            </button>
          </li>
        ))}
        {filtered.length === 0 && <li className="wb-empty muted">没有找到匹配的词条。</li>}
      </ul>
      {filtered.length > limit && (
        <button type="button" className="text-link" onClick={() => setLimit((n) => n + PAGE_LIMIT)}>
          再显示 {Math.min(PAGE_LIMIT, filtered.length - limit)} 个词条
        </button>
      )}
      <div className="dialog-actions">
        <button type="button" className="btn-pill btn-white" onClick={onClose}>关闭</button>
      </div>
    </Dialog>
  )
}
