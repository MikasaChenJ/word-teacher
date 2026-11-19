import { useRef, useState } from 'react'
import { Dialog } from '../components/Dialog'
import { ApiError, httpDataApi, type DataInfo, type ImportCheck } from '../data/api-client'
import { downloadBackup } from '../data/backup'
import { formatDateTime } from '../data/format'
import { describeData } from '../data/schema'
import type { AppData } from '../data/types'

type Props = {
  data: AppData
  info: DataInfo | null
  onReplaceAll: (data: AppData) => Promise<void>
  onClose: () => void
}

export function BackupDialog({ data, info, onReplaceAll, onClose }: Props) {
  const fileInput = useRef<HTMLInputElement>(null)
  const [check, setCheck] = useState<ImportCheck | null>(null)
  const [fileName, setFileName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  const now = describeData(data)
  const latest = info?.backups[0]

  async function pick(file: File | undefined) {
    if (!file) return
    setError('')
    setCheck(null)
    setDone(false)
    setFileName(file.name)
    try {
      setCheck(await httpDataApi.checkImport(await file.text()))
    } catch (e) {
      setError(e instanceof ApiError ? e.message : '读取备份文件失败。')
    }
  }

  async function restore() {
    if (!check) return
    setBusy(true)
    setError('')
    try {
      await onReplaceAll(check.data)
      setDone(true)
      setCheck(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : '恢复失败。')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog title="数据备份" onClose={onClose}>
      <p className="form-hint">
        目前有 <b>{now.students}</b> 个学生、<b>{now.wordbooks}</b> 本词库、<b>{now.lessons}</b> 次上课记录。
        数据保存在这台电脑上的一个文件里，不依赖浏览器：{info && <code className="path">{info.dir}</code>}
        {latest && <>电脑会自动备份，最近一份是 {formatDateTime(latest.time)}（在上面这个文件夹的 backups 里）。</>}
      </p>

      <div className="backup-box">
        <h3>导出</h3>
        <p className="form-hint">存成一个文件，可以拷到别的电脑，或者放着以防万一。</p>
        <button type="button" className="btn-pill btn-green" onClick={() => downloadBackup(data)}>
          导出备份
        </button>
      </div>

      <div className="backup-box">
        <h3>导入</h3>
        <input ref={fileInput} type="file" hidden accept=".json,application/json" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = '' }} />
        <button type="button" className="btn-pill btn-white" onClick={() => fileInput.current?.click()}>
          选择备份文件
        </button>
        {fileName && <span className="muted"> {fileName}</span>}
        {error && <p className="form-hint is-error">{error}</p>}
        {done && <p className="form-hint is-ok">已恢复。</p>}
        {check && (
          <>
            <p className="form-hint is-warn">
              这份备份里有 <b>{check.summary.students}</b> 个学生、<b>{check.summary.wordbooks}</b> 本词库、<b>{check.summary.lessons}</b> 次上课记录。
              导入会<b>替换掉现在的全部数据</b>（现在有 {now.students} 个学生）。替换之前，电脑会先自动留一份现在的数据备份。
            </p>
            <div className="card-actions">
              <button type="button" className="btn-pill btn-red" disabled={busy} onClick={() => void restore()}>用这份备份替换现有数据</button>
            </div>
          </>
        )}
      </div>

      <div className="dialog-actions">
        <button type="button" className="btn-pill btn-white" onClick={onClose}>关闭</button>
      </div>
    </Dialog>
  )
}
