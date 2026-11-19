/// <reference types="node" />
// 用真实词表验证解析器。默认跳过；要跑的话：
//   WT_REAL_XLSX=/路径/词汇表.xlsx WT_REAL_ENTRIES=期望词条数 WT_REAL_ROWS=期望有效行数 npx vitest run tests/real-wordbook.local.test.ts
// 期望值应该用独立于解析器的方式（比如另写一个脚本）数出来，不要用解析器自己的结果。
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseBuffer } from '../src/wordbook/read-file'

const path = process.env.WT_REAL_XLSX

describe.skipIf(!path)('真实词表', () => {
  it('词条数、有效行数和独立统计一致，没有错位', async () => {
    const buf = readFileSync(path!)
    const { result, sheetName } = await parseBuffer(path!.split('/').pop()!, buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer)
    console.log('工作表:', sheetName)
    console.log('统计:', JSON.stringify(result.stats))
    console.log('单元:', result.units.join(','), '| 警告:', result.warnings)
    console.log('前 3 条:', JSON.stringify(result.words.slice(0, 3)))
    const ids = result.words.map((w) => w.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(result.stats.entries).toBe(Number(process.env.WT_REAL_ENTRIES))
    expect(result.stats.rows - result.stats.skipped).toBe(Number(process.env.WT_REAL_ROWS))
    // 没有错位：每个词都有中文，英文里没有中文
    for (const w of result.words) {
      expect(w.meaning).toMatch(/[㐀-鿿]/)
      expect(w.word).not.toMatch(/[㐀-鿿]/)
      expect(w.phonetic === '' || /^[/[]/.test(w.phonetic)).toBe(true)
    }
  })
})
