import { useRef, useState } from 'react'
import { Dialog } from '../components/Dialog'
import type { Wordbook } from '../data/types'
import type { Word } from '../lesson/types'
import { ImportError } from '../wordbook/parse'
import { readWordbookFile, type ReadResult } from '../wordbook/read-file'

export type ImportInput =
  | { mode: 'new'; name: string; words: Word[] }
  | { mode: 'update'; targetId: string; words: Word[] }

type Props = {
  existing: Wordbook[]
  onImport: (input: ImportInput) => void
  onClose: () => void
}

const PREVIEW_ROWS = 6
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

export function ImportDialog({ existing, onImport, onClose }: Props) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [fileName, setFileName] = useState('')
  const [read, setRead] = useState<ReadResult | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [name, setName] = useState('')
  const [choice, setChoice] = useState<'update' | 'new'>('update')

  async function pick(file: File | undefined) {
    if (!file) return
    setBusy(true)
    setError('')
    setRead(null)
    setFileName(file.name)
    try {
      const got = await readWordbookFile(file)
      setRead(got)
      setName(got.suggestedName)
      setChoice('update')
    } catch (e) {
      setError(e instanceof ImportError ? e.message : '读取文件失败，请换一个文件试试。')
    } finally {
      setBusy(false)
    }
  }

  const words = read?.result.words ?? []
  const match = read ? existing.find((b) => sameName(b.name, name)) : undefined
  const updating = Boolean(match) && choice === 'update'
  const nameClash = Boolean(match) && choice === 'new'

  const diff = (() => {
    if (!match) return null
    const oldIds = new Set(match.words.map((w) => w.id))
    const newIds = new Set(words.map((w) => w.id))
    return {
      kept: words.filter((w) => oldIds.has(w.id)).length,
      added: words.filter((w) => !oldIds.has(w.id)).length,
      removed: match.words.filter((w) => !newIds.has(w.id)).length,
    }
  })()

  const canImport = Boolean(read) && !busy && (updating || (name.trim() !== '' && !nameClash))

  function submit() {
    if (!read || !canImport) return
    onImport(updating && match ? { mode: 'update', targetId: match.id, words } : { mode: 'new', name: name.trim(), words })
    onClose()
  }

  return (
    <Dialog title="导入词库" onClose={onClose} wide>
      <input
        ref={fileInput}
        type="file"
        hidden
        accept=".xlsx,.xls,.xlsm,.csv,.tsv,.txt,.json"
        onChange={(e) => {
          void pick(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <div className="import-pick">
        <button type="button" className="btn-pill btn-white" onClick={() => fileInput.current?.click()}>
          {read || error ? '换一个文件' : '选择文件'}
        </button>
        <span className="muted">{busy ? '正在读取……' : fileName || '支持 Excel（.xlsx）、CSV、JSON'}</span>
      </div>

      {!read && !error && !busy && (
        <p className="form-hint">表格里需要有「单词」和「中文」两列（列名类似 English / 单词、Chinese / 中文）；音标、词性、单元三列可有可无。表头不在第一行也没关系，会自动找。</p>
      )}
      {error && <p className="form-hint is-error">{error}</p>}

      {read && (
        <>
          <p className="import-summary num">
            <b>{words.length}</b> 个词条
            <span className="sep" />
            {read.result.units.length > 0 ? `${read.result.units.length} 个单元` : '没有单元列'}
            {read.sheetName && (<><span className="sep" />工作表「{read.sheetName}」</>)}
            {read.result.stats.merged > 0 && (<><span className="sep" />合并了 {read.result.stats.merged} 行重复</>)}
          </p>
          {read.result.warnings.map((w) => (
            <p key={w} className="form-hint is-warn">{w}</p>
          ))}

          <div className="preview" role="table" aria-label="词库预览">
            <div className="preview-row is-head" role="row">
              <span>英文</span><span>音标</span><span>词性</span><span>中文</span><span>单元</span>
            </div>
            {words.slice(0, PREVIEW_ROWS).map((w) => (
              <div className="preview-row" role="row" key={w.id}>
                <span>{w.word}</span>
                <span className="muted">{w.phonetic}</span>
                <span className="muted">{w.pos}</span>
                <span>{w.meaning}</span>
                <span className="muted num">{(w.units ?? []).join('、')}</span>
              </div>
            ))}
            {words.length > PREVIEW_ROWS && <div className="preview-more muted">…… 还有 {words.length - PREVIEW_ROWS} 个</div>}
          </div>

          <label className="field-row">
            <span>词库名</span>
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
          </label>

          {match && diff && (
            <div className="import-choice" role="radiogroup">
              <label className={choice === 'update' ? 'is-on' : ''}>
                <input type="radio" name="mode" checked={choice === 'update'} onChange={() => setChoice('update')} />
                <span>
                  <b>更新「{match.name}」</b>，学生的学习进度保留
                  <small className="num">
                    {diff.kept} 个词条保留进度，新增 {diff.added} 个
                    {diff.removed > 0 ? `，${diff.removed} 个词条不在新表里了（这些词的进度不再计入）` : ''}
                  </small>
                </span>
              </label>
              <label className={choice === 'new' ? 'is-on' : ''}>
                <input type="radio" name="mode" checked={choice === 'new'} onChange={() => setChoice('new')} />
                <span><b>另存为一本新词库</b>（学生的进度不会带过去）</span>
              </label>
              {nameClash && <p className="form-hint is-warn">另存为新词库需要换一个不同的名字。</p>}
            </div>
          )}
        </>
      )}

      <div className="dialog-actions">
        <button type="button" className="btn-pill btn-white" onClick={onClose}>取消</button>
        <button type="button" className="btn-pill btn-green" disabled={!canImport} onClick={submit}>
          {updating ? '更新词库' : `导入 ${words.length} 个词`}
        </button>
      </div>
    </Dialog>
  )
}
