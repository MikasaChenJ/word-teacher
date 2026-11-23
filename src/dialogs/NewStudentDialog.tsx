import { useState } from 'react'
import { Dialog } from '../components/Dialog'
import { PROFILE_MAX, type Wordbook } from '../data/types'

type Props = {
  wordbooks: Wordbook[]
  existingNames: string[]
  onCreate: (input: { name: string; note: string; wordbookId: string | null; grade: string; teacher: string }) => void
  onClose: () => void
}

export function NewStudentDialog({ wordbooks, existingNames, onCreate, onClose }: Props) {
  const [name, setName] = useState('')
  const [grade, setGrade] = useState('')
  const [teacher, setTeacher] = useState('')
  const [note, setNote] = useState('')
  const [wordbookId, setWordbookId] = useState<string>(wordbooks[0]?.id ?? '')
  const trimmed = name.trim()
  const duplicate = existingNames.some((n) => n === trimmed)

  const submit = () => {
    if (!trimmed) return
    onCreate({ name: trimmed, note: note.trim(), wordbookId: wordbookId || null, grade: grade.trim(), teacher: teacher.trim() })
    onClose()
  }

  return (
    <Dialog title="新建学生" onClose={onClose}>
      <label className="field-row">
        <span>姓名</span>
        <input className="input" value={name} autoFocus placeholder="学生姓名" onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
      </label>
      {duplicate && <p className="form-hint is-warn">已经有一个同名的学生了，可以继续创建，名单里会有两个同名的。</p>}
      <label className="field-row">
        <span>词库</span>
        <select className="input" value={wordbookId} onChange={(e) => setWordbookId(e.target.value)}>
          <option value="">稍后再选</option>
          {wordbooks.map((b) => (
            <option key={b.id} value={b.id}>{b.name}（{b.words.length} 词）</option>
          ))}
        </select>
      </label>
      <label className="field-row">
        <span>年级</span>
        <input className="input" value={grade} maxLength={PROFILE_MAX} placeholder="可不填，比如高二" onChange={(e) => setGrade(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
      </label>
      <label className="field-row">
        <span>代课老师</span>
        <input className="input" value={teacher} maxLength={PROFILE_MAX} placeholder="可不填，导出评价和反馈时用" onChange={(e) => setTeacher(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
      </label>
      <label className="field-row">
        <span>备注</span>
        <input className="input" value={note} placeholder="可不填，比如联系方式" onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && submit()} />
      </label>
      <div className="dialog-actions">
        <button type="button" className="btn-pill btn-white" onClick={onClose}>取消</button>
        <button type="button" className="btn-pill btn-green" disabled={!trimmed} onClick={submit}>创建</button>
      </div>
    </Dialog>
  )
}
