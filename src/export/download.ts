import type { SheetInput, PdfFonts } from './pdf'
import { SHEET_LABEL, sheetFilename, type SheetTemplate } from './sheets'

let fontCache: Promise<PdfFonts> | null = null

/** 字体文件放在页面旁边（public/fonts），第一次导出时读一次。读失败不缓存，下次还能重试。 */
function loadFonts(): Promise<PdfFonts> {
  fontCache ??= Promise.all(['/fonts/NotoSansSC-Regular.subset.ttf', '/fonts/NotoSans-Regular.subset.ttf'].map(async (url) => {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`读取字体失败（${res.status}）`)
    return new Uint8Array(await res.arrayBuffer())
  })).then(([cjk, latin]) => ({ cjk: cjk!, latin: latin! }))
  fontCache.catch(() => { fontCache = null })
  return fontCache
}

export function saveFile(bytes: Uint8Array, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }))
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

export type ExportRequest = {
  student: string
  /** YYYY-MM-DD */
  date: string
  templates: SheetTemplate[]
  build: (template: SheetTemplate) => Pick<SheetInput, 'items' | 'withAnswers'> & { title?: string }
}

/** 生成并逐个保存为独立的 PDF（不再打包成 zip）。返回所有保存的文件名。 */
export async function exportSheets({ student, date, templates, build }: ExportRequest): Promise<string[]> {
  const [{ buildSheetPdf }, fonts] = await Promise.all([import('./pdf'), loadFonts()])
  const files: { name: string; bytes: Uint8Array }[] = []
  for (const template of templates) {
    const part = build(template)
    const bytes = await buildSheetPdf({ title: part.title ?? `${student} · ${date} · ${SHEET_LABEL[template]}`, template, items: part.items, withAnswers: part.withAnswers }, fonts)
    files.push({ name: sheetFilename(student, date, template), bytes })
  }
  for (let i = 0; i < files.length; i += 1) {
    if (i > 0) await new Promise((resolve) => window.setTimeout(resolve, 150))
    saveFile(files[i]!.bytes, files[i]!.name, 'application/pdf')
  }
  return files.map((f) => f.name)
}
