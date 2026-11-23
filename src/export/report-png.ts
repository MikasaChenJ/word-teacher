import type { FeedbackReport, ReportWord } from '../data/reports'

const WIDTH = 440
const MAX_IMAGE_HEIGHT = 16_384
const PADDING = 24
const BODY_WIDTH = WIDTH - PADDING * 2
const FONT = 'system-ui, "Noto Sans CJK SC", sans-serif'
const INK = '#183d36'
const ACCENT = '#14634f'
const MINT = '#e6f4ee'

type Line = { text: string; size: number; color: string; bold?: boolean }
type WordCell = { english: Line[]; meaning: Line[] }
type WordRow = { cells: WordCell[]; height: number }
type Row = Line | WordRow | null
type Section = { title: string; lines: Row[] }

function font(line: Line) {
  return `${line.bold ? 700 : 400} ${line.size}px ${FONT}`
}

function wrap(ctx: CanvasRenderingContext2D, text: string, line: Omit<Line, 'text'>, width = BODY_WIDTH): Line[] {
  ctx.font = font({ text, ...line })
  return text.split(/\r?\n/).flatMap((paragraph) => {
    const result: Line[] = []
    let current = ''
    function push() {
      result.push({ text: current.trimEnd(), ...line })
      current = ''
    }
    for (const token of paragraph.match(/[\x21-\x7e]+|[^\x21-\x7e]/gu) ?? []) {
      if (ctx.measureText(current + token).width > width && current) push()
      if (!current && !token.trim()) continue
      if (ctx.measureText(token).width <= width) current += token
      else {
        for (const char of token) {
          if (ctx.measureText(current + char).width > width && current) push()
          current += char
        }
      }
    }
    push()
    return result
  })
}

const lineHeight = (line: Line) => line.size + 8
const heading = { size: 17, bold: true, color: ACCENT }
const body = { size: 15, color: INK }
const WORD_GAP = 6
const CELL_WIDTH = (BODY_WIDTH - WORD_GAP) / 2
const ENGLISH_WIDTH = 83
const WORD_PADDING = 6
const WORD_LINE_HEIGHT = 18
const MAX_WORD_LINES = 24

function wordRows(ctx: CanvasRenderingContext2D, words: ReportWord[]): WordRow[] {
  const rows: WordRow[] = []
  for (let i = 0; i < words.length; i += 2) {
    const cells = words.slice(i, i + 2).map(({ english, meaning }) => ({
      english: wrap(ctx, english, { size: 13, color: INK, bold: true }, ENGLISH_WIDTH),
      meaning: wrap(ctx, meaning, { size: 13, color: INK }, CELL_WIDTH - ENGLISH_WIDTH - WORD_PADDING * 3),
    }))
    const maxLines = Math.max(...cells.map(({ english, meaning }) => Math.max(english.length, meaning.length)))
    for (let offset = 0; offset < maxLines; offset += MAX_WORD_LINES) {
      rows.push({
        cells: cells.map(({ english, meaning }) => ({
          english: english.slice(offset, offset + MAX_WORD_LINES),
          meaning: meaning.slice(offset, offset + MAX_WORD_LINES),
        })),
        height: Math.min(maxLines - offset, MAX_WORD_LINES) * WORD_LINE_HEIGHT + WORD_PADDING * 2 + WORD_GAP,
      })
    }
  }
  return rows
}

function rowHeight(row: Row) {
  if (!row) return 5
  return 'cells' in row ? row.height : lineHeight(row)
}

function sectionHeight(ctx: CanvasRenderingContext2D, section: Section) {
  const titleHeight = wrap(ctx, section.title, heading).length * (heading.size + 8)
  return titleHeight + section.lines.reduce((height, line) => height + rowHeight(line), 0) + 12
}

function reportSections(ctx: CanvasRenderingContext2D, report: FeedbackReport, comment: string): Section[] {
  return [...report.sections, { title: '老师点评', lines: [comment.trim() || '暂无点评'] }].map((section) => {
    const lines: Row[] = section.lines.flatMap((text, index) => [...(index ? [null] : []), ...wrap(ctx, text, body)])
    if ('wordGroups' in section) {
      for (const { label, words } of section.wordGroups ?? []) {
        lines.push(null)
        if (label) lines.push(...wrap(ctx, label, { size: 14, color: ACCENT, bold: true }))
        lines.push(...wordRows(ctx, words))
      }
    }
    return { title: section.title, lines }
  })
}

async function buildReportPng(report: FeedbackReport, comment: string): Promise<Blob> {
  await document.fonts.ready
  const canvas = document.createElement('canvas')
  const context = canvas.getContext('2d')
  if (!context) throw new Error('当前浏览器无法生成 PNG 图片')
  const ctx = context
  const title = { text: report.title, size: 27, bold: true, color: ACCENT }
  const period = { text: report.period, size: 15, color: INK }
  const details = report.details.flatMap((text) => wrap(ctx, text, body))
  const summary = report.summary ? wrap(ctx, report.summary, { ...body, color: ACCENT, bold: true }) : []
  const headerHeight = 24 + lineHeight(title) + lineHeight(period) + 16 + details.length * 23 + 16 + 66 + 24 + summary.length * 23
  const sections = reportSections(ctx, report, comment)
  const height = headerHeight + sections.reduce((sum, section) => sum + sectionHeight(ctx, section), 0) + PADDING
  if (height > MAX_IMAGE_HEIGHT) throw new Error('报告太长，无法复制成一张图片。请缩短复习日期范围后重试。')
  const scale = Math.min(2, MAX_IMAGE_HEIGHT / height)
  canvas.width = Math.ceil(WIDTH * scale)
  canvas.height = Math.ceil(height * scale)
  ctx.scale(scale, scale)
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, WIDTH, height)
  ctx.fillStyle = ACCENT
  ctx.fillRect(0, 0, WIDTH, 5)
  ctx.textBaseline = 'top'

  let y = 24
  function draw(line: Line, x = PADDING) {
    ctx.font = font(line)
    ctx.fillStyle = line.color
    ctx.fillText(line.text, x, y)
  }
  function lines(list: Line[]) {
    for (const line of list) {
      draw(line)
      y += lineHeight(line)
    }
  }

  lines([title, period])
  y += 16
  lines(details)
  y += 16
  ctx.fillStyle = MINT
  ctx.fillRect(PADDING, y, BODY_WIDTH, 66)
  const top = y
  for (const [i, stat] of report.stats.entries()) {
    const x = PADDING + 14 + i * (BODY_WIDTH / report.stats.length)
    y = top + 9
    draw({ text: stat.label, size: 13, color: ACCENT }, x)
    y = top + 29
    draw({ text: String(stat.count), size: 24, color: INK, bold: true }, x)
  }

  y = headerHeight
  if (summary.length) {
    y -= summary.length * 23 + 9
    lines(summary)
    y = headerHeight
  }
  for (const section of sections) {
    lines(wrap(ctx, section.title, heading))
    for (const row of section.lines) {
      if (!row) {
        y += rowHeight(row)
      } else if ('cells' in row) {
        const top = y
        for (const [column, cell] of row.cells.entries()) {
          if (!cell.english.length && !cell.meaning.length) continue
          const x = PADDING + column * (CELL_WIDTH + WORD_GAP)
          ctx.fillStyle = '#f8fcfa'
          ctx.fillRect(x, top, CELL_WIDTH, row.height - WORD_GAP)
          ctx.strokeStyle = '#dceae4'
          ctx.strokeRect(x + .5, top + .5, CELL_WIDTH - 1, row.height - WORD_GAP - 1)
          for (const [i, line] of cell.english.entries()) {
            y = top + WORD_PADDING + i * WORD_LINE_HEIGHT
            draw(line, x + WORD_PADDING)
          }
          for (const [i, line] of cell.meaning.entries()) {
            y = top + WORD_PADDING + i * WORD_LINE_HEIGHT
            draw(line, x + ENGLISH_WIDTH + WORD_PADDING * 2)
          }
        }
        y = top + row.height
      } else {
        lines([row])
      }
    }
    y += 12
  }
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('无法生成 PNG 图片。')), 'image/png')
  })
}

export function copyReportPng(report: FeedbackReport, comment: string): Promise<void> {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    return Promise.reject(new Error('当前浏览器不支持复制 PNG，请使用支持图片剪贴板的浏览器。'))
  }
  const image = buildReportPng(report, comment)
  // 在点击事件里调用 write，让浏览器在图片生成完成后写入剪贴板。
  return Promise.all([image, navigator.clipboard.write([new ClipboardItem({ 'image/png': image })])]).then(() => undefined)
}
