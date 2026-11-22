import type { ReactNode, Ref } from 'react'
import { ChevronLeft } from 'lucide-react'
import { Ribbon, type RibbonTone } from './Ribbon'

type Props = {
  title: string
  tone?: RibbonTone
  onBack?: () => void
  /** 右上角的小按钮 */
  right?: ReactNode
  /** 底栏（用 StageFooter） */
  footer?: ReactNode
  bodyRef?: Ref<HTMLElement>
  children: ReactNode
}

/** 学生名单、学生详情、词库管理这些页面的外壳：和上课页同一块薄荷绿面板。 */
export function AppShell({ title, tone = 'green', onBack, right, footer, bodyRef, children }: Props) {
  return (
    <div className="shell">
      <main className="panel">
        {onBack && (
          <button type="button" className="back-pill" onClick={onBack}>
            <ChevronLeft className="ico" strokeWidth={2.4} />
            返回
          </button>
        )}
        <Ribbon label={title} tone={tone} />
        {right && <div className="panel-right">{right}</div>}
        <section className="app-body" ref={bodyRef}>
          <div className="app-col">{children}</div>
        </section>
        {footer}
      </main>
    </div>
  )
}
