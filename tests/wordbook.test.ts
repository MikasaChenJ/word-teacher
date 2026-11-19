import * as XLSX from 'xlsx'
import { describe, expect, it } from 'vitest'
import { ImportError, jsonToTable, parseDelimited, parseTable, pickBestSheet } from '../src/wordbook/parse'
import { decodeText, parseBuffer } from '../src/wordbook/read-file'

const enc = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer

/** 造一个和真实词表同结构的 xlsx：合并的标题和说明行、表头在第 3 行、空音标、合并的末尾说明、第二张统计表 */
function fixtureXlsx(): ArrayBuffer {
  const note = '数据严格来源于教材参考书。短语及词性相关性强的条目保留原书合并写法。'
  const aoa: unknown[][] = [
    ['人教版示例词库 · Units 1-2'],
    ['已补充音标 + 词性不同且意思不同的条目已拆分成独立行（例如 cheap adj. 便宜的 / adv. 低廉地）'],
    ['Unit', 'English (单词/短语)', 'Phonetic (音标)', 'POS (词性)', 'Chinese (中文意思)', 'Textbook Page'],
    [1, 'bring about', '', 'phrase', '带来；引起', 'p.1'],
    [1, 'rough', '/rʌf/', 'adj.', '崎岖的', 'p.2'],
    [1, 'socialist', '/ˈsəʊʃəlɪst/', 'adj.', '社会主义的', 'p.3'],
    [1, 'socialist', '/ˈsəʊʃəlɪst/', 'n.', '社会主义者', 'p.3'],
    [1, 'valuable', '', 'adj.', '宝贵的；贵重的', 'p.4'],
    [2, 'Valuable', '/ˈvæljuəbl/', 'adj.', '宝贵的；贵重的', 'p.9'],
    [2, 'light', '/laɪt/', 'n.', '光', 'p.10'],
    [2, 'light', '/laɪt/', 'n.', '灯', 'p.10'],
    [note],
  ]
  const sheet1 = XLSX.utils.aoa_to_sheet(aoa)
  sheet1['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 5 } },
    { s: { r: 1, c: 0 }, e: { r: 1, c: 5 } },
    { s: { r: aoa.length - 1, c: 0 }, e: { r: aoa.length - 1, c: 5 } },
  ]
  const sheet2 = XLSX.utils.aoa_to_sheet([['Unit', '词数', '重点词'], [1, 5, 2], [2, 3, 1]])
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, sheet1, 'Units 1-2 词汇表')
  XLSX.utils.book_append_sheet(wb, sheet2, '按单元统计')
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
}

describe('读 xlsx（结构和真实词表一样）', () => {
  it('找到第 3 行的表头，跳过标题行、说明行和末尾的合并说明', async () => {
    const got = await parseBuffer('测试词库.xlsx', fixtureXlsx())
    expect(got.suggestedName).toBe('测试词库')
    expect(got.sheetName).toBe('Units 1-2 词汇表')
    expect(got.result.headerRow).toBe(2)
    expect(got.result.stats).toEqual({ rows: 9, entries: 7, merged: 1, skipped: 1, renamed: 1 })
    expect(got.result.warnings.join(' ')).toContain('跳过')
  })

  it('空音标的行不会让后面的列错位', async () => {
    const { words } = (await parseBuffer('a.xlsx', fixtureXlsx())).result
    const phrase = words.find((w) => w.word === 'bring about')!
    expect(phrase).toMatchObject({ id: 'bring about|', phonetic: '', pos: '', meaning: '带来；引起', unit: '1' })
    expect(words.find((w) => w.word === 'rough')).toMatchObject({ phonetic: '/rʌf/', pos: 'adj.', meaning: '崎岖的' })
  })

  it('不同词性分开保留；同词同词性同意思合并，记下所有单元，音标取有的那个', async () => {
    const { words } = (await parseBuffer('a.xlsx', fixtureXlsx())).result
    expect(words.filter((w) => w.word === 'socialist').map((w) => w.id)).toEqual(['socialist|adj.', 'socialist|n.'])
    const valuable = words.filter((w) => w.word.toLowerCase() === 'valuable')
    expect(valuable).toHaveLength(1)
    expect(valuable[0]).toMatchObject({ id: 'valuable|adj.', unit: '1', units: ['1', '2'], phonetic: '/ˈvæljuəbl/' })
  })

  it('同词同词性但意思不同：都保留，第二个 id 加 #2', async () => {
    const { words } = (await parseBuffer('a.xlsx', fixtureXlsx())).result
    expect(words.filter((w) => w.word === 'light').map((w) => [w.id, w.meaning])).toEqual([
      ['light|n.', '光'],
      ['light|n.#2', '灯'],
    ])
  })

  it('有多张工作表时挑能读到最多单词的，跳过"按单元统计"', async () => {
    const got = await parseBuffer('a.xlsx', fixtureXlsx())
    expect(got.sheetName).toBe('Units 1-2 词汇表')
    expect(got.result.units).toEqual(['1', '2'])
  })

  it('数字单元格（1）和文本单元格（"1"）读出来一样', () => {
    const a = parseTable([['Unit', 'English', 'Chinese'], ['1', 'a', '甲']]).words[0]!
    const b = parseTable([['Unit', 'English', 'Chinese'], ['1.0', 'a', '甲']]).words[0]!
    expect(a.unit).toBe('1')
    expect(b.unit).toBe('1')
  })

  it('损坏的 xlsx 给出明确的中文提示', async () => {
    await expect(parseBuffer('坏了.xlsx', enc('这根本不是 Excel'))).rejects.toBeInstanceOf(ImportError)
  })
})

describe('词条 id 稳定', () => {
  const base = [['Unit', 'English', 'POS', 'Chinese'], ['1', 'Cheap', 'adj.', '便宜的'], ['1', 'cheap', 'adv.', '低廉地']]

  it('改释义、挪单元、调整顺序、改大小写，id 都不变', () => {
    const before = parseTable(base).words.map((w) => w.id)
    const edited = [['Unit', 'English', 'POS', 'Chinese'], ['5', 'cheap', 'adv.', '价格低地'], ['3', 'CHEAP', 'adj.', '价廉的']]
    expect(parseTable(edited).words.map((w) => w.id).sort()).toEqual([...before].sort())
    expect(before).toEqual(['cheap|adj.', 'cheap|adv.'])
  })

  it('id 里没有单元号也没有中文', () => {
    for (const w of parseTable(base).words) {
      expect(w.id).not.toMatch(/\d/)
      expect(w.id).not.toMatch(/[一-鿿]/)
    }
  })
})

describe('csv / txt', () => {
  it('带表头的 csv', async () => {
    const csv = '单词,音标,词性,中文\nhello,/həˈləʊ/,int.,你好\nworld,/wɜːld/,n.,世界\n'
    const got = await parseBuffer('单词表.csv', enc(csv))
    expect(got.result.words.map((w) => [w.word, w.phonetic, w.pos, w.meaning])).toEqual([
      ['hello', '/həˈləʊ/', 'int.', '你好'],
      ['world', '/wɜːld/', 'n.', '世界'],
    ])
    expect(got.result.headerRow).toBe(0)
  })

  it('没有表头：按内容推断各列，并提示用户确认', async () => {
    const csv = '1,hello,/həˈləʊ/,int.,你好\n1,world,/wɜːld/,n.,世界\n2,apple,/ˈæpl/,n.,苹果\n'
    const got = await parseBuffer('无表头.csv', enc(csv))
    expect(got.result.headerRow).toBeNull()
    expect(got.result.words[0]).toMatchObject({ word: 'hello', phonetic: '/həˈləʊ/', pos: 'int.', meaning: '你好', unit: '1' })
    expect(got.result.warnings.join(' ')).toContain('推断')
  })

  it('只有两列（单词 + 中文）也能读', async () => {
    const got = await parseBuffer('两列.txt', enc('hello\t你好\nworld\t世界\n'))
    expect(got.result.words.map((w) => w.word)).toEqual(['hello', 'world'])
  })

  it('引号里有逗号和换行', () => {
    expect(parseDelimited('a,b\n"x, y","第一行\n第二行"\n')).toEqual([['a', 'b'], ['x, y', '第一行\n第二行']])
    expect(parseDelimited('a,b\n"say ""hi""",好\n')).toEqual([['a', 'b'], ['say "hi"', '好']])
  })

  it('Windows 换行、分号和 tab 分隔、开头的 BOM', () => {
    expect(parseDelimited('﻿a;b\r\nc;d\r\n')).toEqual([['a', 'b'], ['c', 'd']])
    expect(parseDelimited('a\tb\nc\td')).toEqual([['a', 'b'], ['c', 'd']])
  })

  it('GBK 编码的 csv（国内 Excel 另存的）不会乱码', () => {
    // "word,中文\nhello,你好" 的 GBK 字节
    const ascii = (t: string) => [...new TextEncoder().encode(t)]
    const bytes = new Uint8Array([...ascii('word,'), 0xd6, 0xd0, 0xce, 0xc4, 0x0a, ...ascii('hello,'), 0xc4, 0xe3, 0xba, 0xc3])
    const text = decodeText(bytes.buffer as ArrayBuffer)
    expect(text).toBe('word,中文\nhello,你好')
  })

  it('UTF-8 的中文不会被误判成 GBK', () => {
    expect(decodeText(enc('单词,中文\nhello,你好'))).toBe('单词,中文\nhello,你好')
  })
})

describe('json', () => {
  it('{ name, words: [...] }，键名中英文都行', async () => {
    const json = JSON.stringify({ name: '我的词库', words: [{ word: 'hello', phonetic: '/h/', meaning: '你好', unit: 1 }, { 单词: 'world', 中文: '世界' }] })
    const got = await parseBuffer('x.json', enc(json))
    expect(got.suggestedName).toBe('我的词库')
    expect(got.result.words.map((w) => [w.word, w.meaning, w.unit])).toEqual([['hello', '你好', '1'], ['world', '世界', '']])
  })

  it('直接是数组', () => {
    expect(jsonToTable([{ english: 'a', chinese: '甲' }]).table[1]).toEqual(['a', '', '', '甲', ''])
  })

  it('格式不对给出明确提示', async () => {
    await expect(parseBuffer('x.json', enc('{"foo": 1}'))).rejects.toBeInstanceOf(ImportError)
    await expect(parseBuffer('x.json', enc('不是 json'))).rejects.toBeInstanceOf(ImportError)
  })
})

describe('错误和边界', () => {
  it('找不到单词和中文两列', () => {
    expect(() => parseTable([['姓名', '年龄'], ['张三', '12']])).toThrow(ImportError)
    expect(() => parseTable([])).toThrow(ImportError)
  })

  it('有表头但没有任何有效行', () => {
    expect(() => parseTable([['English', 'Chinese']])).toThrow('没有读到任何单词')
  })

  it('不支持的文件类型', async () => {
    await expect(parseBuffer('a.pdf', enc('x'))).rejects.toThrow('不支持')
  })

  it('说明文字（没有英文字母）落在单词列时被跳过，而不是当成单词', () => {
    const got = parseTable([['English', 'Chinese'], ['hello', '你好'], ['数据来源于教材', '说明']])
    expect(got.words.map((w) => w.word)).toEqual(['hello'])
    expect(got.stats.skipped).toBe(1)
  })

  it('单元格前后空格、全角空格、连续空格都被清理', () => {
    const got = parseTable([['English', 'Chinese'], ['  be covered   with ', ' 被覆盖　']])
    expect(got.words[0]).toMatchObject({ word: 'be covered with', meaning: '被覆盖' })
  })

  it('pickBestSheet：每张表都读不了就报第一个错误', () => {
    expect(() => pickBestSheet([{ name: 'a', rows: [['x']] }])).toThrow(ImportError)
    expect(pickBestSheet([
      { name: '小', rows: [['English', 'Chinese'], ['a', '甲']] },
      { name: '大', rows: [['English', 'Chinese'], ['a', '甲'], ['b', '乙']] },
    ]).name).toBe('大')
  })
})
