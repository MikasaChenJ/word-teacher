import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { buildSheetPdf, type PdfFonts } from '../src/export/pdf'
import { answerLine, isFillIn, sanitizeFilenamePart, sheetFilename, sheetItems, sheetLine, zipFilename, type SheetItem } from '../src/export/sheets'
import { makeWords } from './helpers'

const fonts = (): PdfFonts => ({
  cjk: new Uint8Array(readFileSync('public/fonts/NotoSansSC-Regular.subset.ttf')),
  latin: new Uint8Array(readFileSync('public/fonts/NotoSans-Regular.subset.ttf')),
})

const item = (over: Partial<SheetItem> = {}): SheetItem => ({ text: 'socialist', phonetic: '/ˈsəʊʃəlɪst/', meaning: 'n. 社会主义者', note: '', ...over })

describe('练习单内容', () => {
  it('五种版式的每一行', () => {
    expect(sheetLine('zh_to_en', item(), 0)).toBe('1. n. 社会主义者')
    expect(sheetLine('en_to_zh', item(), 1)).toBe('2. socialist')
    expect(sheetLine('en_phonetic', item(), 2)).toBe('3. socialist  /ˈsəʊʃəlɪst/')
    expect(sheetLine('en_phonetic', item({ phonetic: 'ˈsəʊʃəlɪst' }), 0)).toBe('1. socialist  [ˈsəʊʃəlɪst]')
    expect(sheetLine('en_phonetic', item({ phonetic: '' }), 0)).toBe('1. socialist')
    expect(sheetLine('bilingual', item(), 0)).toBe('1. socialist  n. 社会主义者')
    expect(sheetLine('en_with_notes', item({ note: '常和 of 连用' }), 0)).toBe('1. socialist  老师笔记：常和 of 连用')
    expect(sheetLine('en_with_notes', item(), 0)).toBe('1. socialist')
  })

  it('答案页、填空类判断', () => {
    expect(answerLine('zh_to_en', item(), 0)).toBe('1. n. 社会主义者  →  socialist')
    expect(answerLine('en_to_zh', item(), 0)).toBe('1. socialist  →  n. 社会主义者')
    expect(isFillIn('zh_to_en') && isFillIn('en_to_zh')).toBe(true)
    expect(['en_phonetic', 'bilingual', 'en_with_notes'].some((t) => isFillIn(t as never))).toBe(false)
  })

  it('取词：按学过的顺序，只要没掌握的，词库里没有的词跳过，笔记带上', () => {
    const words = makeWords(6)
    const record = { studied: ['w3|', 'w1|', 'gone|', 'w5|'], unmastered: ['w1|', 'w5|', 'gone|'] }
    const notes = { 'w1|': '  易错  ' }
    const all = sheetItems(record, words, notes, 'all')
    expect(all.map((i) => i.text)).toEqual(['w3', 'w1', 'w5'])
    expect(all[1]!.note).toBe('易错')
    expect(sheetItems(record, words, notes, 'unmastered').map((i) => i.text)).toEqual(['w1', 'w5'])
  })

  it('文件名：学生名-日期-版本名，去掉 Windows 不允许的字符', () => {
    expect(sheetFilename('小明', '2026-11-19', 'zh_to_en')).toBe('小明-2026-11-19-中填英.pdf')
    expect(sheetFilename('a/b:c*?"<>|\\d', '2026-11-19', 'en_with_notes')).toBe('a_b_c_______d-2026-11-19-笔记版.pdf')
    expect(sanitizeFilenamePart('   ')).toBe('练习单')
    expect(zipFilename('小明', '2026-11-19')).toBe('小明-2026-11-19-练习单.zip')
  })
})

describe('生成 PDF', () => {
  it('能生成合法的 PDF；填空类附答案页多一页；很多词会分页', async () => {
    const items = Array.from({ length: 80 }, (_, i) => item({ text: `word${i}`, meaning: `v. 勇敢面对；经受（困难）${i}` }))
    const plain = await buildSheetPdf({ title: '小明 · 2026-11-19 · 中填英', template: 'zh_to_en', items, withAnswers: false }, fonts())
    expect(new TextDecoder().decode(plain.slice(0, 5))).toBe('%PDF-')
    const a = await PDFDocument.load(plain)
    expect(a.getPageCount()).toBeGreaterThan(1)
    const withAnswers = await buildSheetPdf({ title: 'x', template: 'zh_to_en', items, withAnswers: true }, fonts())
    expect((await PDFDocument.load(withAnswers)).getPageCount()).toBeGreaterThan(a.getPageCount())
    // 非填空类不会有答案页
    const notes = await buildSheetPdf({ title: 'x', template: 'en_with_notes', items: items.slice(0, 3), withAnswers: true }, fonts())
    expect((await PDFDocument.load(notes)).getPageCount()).toBe(1)
  })

  it('两个字体都没有的字、很长的笔记、空列表都不会让生成失败', async () => {
    const weird = item({ text: 'a😀b', meaning: '罕见字：𠀀', note: '很长的笔记'.repeat(300) })
    const pdf = await buildSheetPdf({ title: '标题'.repeat(30), template: 'en_with_notes', items: [weird], withAnswers: false }, fonts())
    expect((await PDFDocument.load(pdf)).getPageCount()).toBeGreaterThanOrEqual(1)
    const empty = await buildSheetPdf({ title: 'x', template: 'bilingual', items: [], withAnswers: false }, fonts())
    expect((await PDFDocument.load(empty)).getPageCount()).toBe(1)
  })
})
