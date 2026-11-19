import { X } from 'lucide-react'
import { Ribbon } from './Ribbon'

function Shell({ tone, children }: { tone: 'green' | 'amber'; children: React.ReactNode }) {
  return (
    <div className="shell">
      <main className="panel">
        <Ribbon label="词课堂" tone={tone} />
        <section className="app-body">
          <div className="app-col">{children}</div>
        </section>
      </main>
    </div>
  )
}

export function LoadingScreen() {
  return (
    <Shell tone="green">
      <div className="empty">
        <p>正在读取数据……</p>
      </div>
    </Shell>
  )
}

/** 启动时连不上本机服务（它负责保存学生数据和缓存发音）。 */
export function ServiceDownScreen({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  return (
    <Shell tone="amber">
      <section className="card">
        <h3>连不上本机服务</h3>
        <p className="card-text">词课堂需要一个在后台运行的小程序来保存学生数据、缓存发音。现在连不上它，所以先不让你上课，免得上完课没地方保存。</p>
        <ol className="steps">
          <li>请确认启动词课堂时打开的那个黑色窗口（Mac 上是「终端」窗口）<b>还开着</b>，没有被关掉。</li>
          <li>如果已经关了，重新双击「启动」文件，等它自动打开浏览器。</li>
          <li>浏览器地址应该是 <b>http://127.0.0.1:5180</b>。</li>
        </ol>
        {error && error !== '连不上本机服务' && <p className="form-hint is-error">详细信息：{error}</p>}
        <div className="card-actions">
          <button type="button" className="btn-pill btn-green" onClick={onRetry}>重试</button>
        </div>
      </section>
    </Shell>
  )
}

type ToastsProps = { notice: string | null; error: string | null; onDismissNotice: () => void; onDismissError: () => void }

/** 顶部的提示条：保存失败（红）、数据自动恢复或迁移（绿）。 */
export function Toasts({ notice, error, onDismissNotice, onDismissError }: ToastsProps) {
  if (!notice && !error) return null
  return (
    <div className="toasts" role="status">
      {error && (
        <div className="toast is-error">
          <span>{error}</span>
          <button type="button" aria-label="关闭" onClick={onDismissError}><X className="ico" strokeWidth={2.4} /></button>
        </div>
      )}
      {notice && (
        <div className="toast">
          <span>{notice}</span>
          <button type="button" aria-label="关闭" onClick={onDismissNotice}><X className="ico" strokeWidth={2.4} /></button>
        </div>
      )}
    </div>
  )
}
