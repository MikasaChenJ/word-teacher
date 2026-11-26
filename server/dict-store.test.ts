import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { appendToNote, type DictEntry } from '../src/dict/types'
import { createDictStore, parseYoudaoJson } from './dict-store.ts'

describe('解析有道词典响应', () => {
  it('提取音标、分词性释义、词形变化、短语与双语例句', () => {
    const parsed = parseYoudaoJson({
      input: 'rough',
      ec: {
        word: {
          'return-phrase': 'rough',
          ukphone: 'rʌf',
          usphone: 'rʌf',
          trs: [
            { pos: 'adj.', tran: '粗糙的，不平的' },
            { pos: 'n.', tran: '草稿' },
          ],
          wfs: [{ wf: { name: '复数', value: 'roughs' } }],
        },
      },
      rel_word: {
        rels: [
          { rel: { pos: 'adv.', words: [{ word: 'roughly', tran: '粗糙地；概略地' }] } },
          { rel: { pos: 'n.', words: [{ word: 'roughness', tran: '粗糙（度）' }] } },
        ],
      },
      phrs: {
        phrs: [
          { headword: 'in rough', translation: '作为草稿' },
          { headword: 'in the rough', translation: '大致上' },
        ],
      },
      blng_sents_part: {
        'sentence-pair': [
          { sentence: 'He made a <b>rough</b> sketch.', 'sentence-translation': '他画了一张草图。' },
        ],
      },
    }, 'rough')

    expect(parsed).toEqual({
      word: 'rough',
      ukPhone: 'rʌf',
      usPhone: 'rʌf',
      trs: [
        { pos: 'adj.', tran: '粗糙的，不平的' },
        { pos: 'n.', tran: '草稿' },
      ],
      relWords: [
        { pos: 'adv.', word: 'roughly', tran: '粗糙地；概略地' },
        { pos: 'n.', word: 'roughness', tran: '粗糙（度）' },
      ],
      wfs: [{ name: '复数', value: 'roughs' }],
      phrases: [
        { headword: 'in rough', tran: '作为草稿' },
        { headword: 'in the rough', tran: '大致上' },
      ],
      examples: [{ en: 'He made a rough sketch.', zh: '他画了一张草图。' }],
    })
  })

  it('无基础释义时回退网络释义；完全为空时返回 null', () => {
    const web = parseYoudaoJson({
      web_trans: { 'web-translation': [{ trans: [{ value: '词条一' }, { value: '词条二' }] }] },
    }, 'foo')
    expect(web?.trs).toEqual([{ pos: '网络', tran: '词条一；词条二' }])
    expect(parseYoudaoJson({}, 'nope')).toBeNull()
  })
})

describe('词典本地缓存', () => {
  let dir: string
  beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wt-dict-')) })
  afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

  it('首次查询落盘，再次查询直接命中磁盘；并发请求只查一次', async () => {
    let calls = 0
    const sample: DictEntry = { word: 'rough', trs: [{ pos: 'adj.', tran: '粗糙的' }] }
    const store = createDictStore({
      dir,
      fetchDict: async () => {
        calls += 1
        await new Promise((r) => setTimeout(r, 20))
        return sample
      },
    })
    const [a, b] = await Promise.all([store.get('Rough'), store.get(' rough ')])
    expect(a).toEqual(sample)
    expect(b).toEqual(sample)
    expect(calls).toBe(1)

    const again = await store.get('rough')
    expect(again).toEqual(sample)
    expect(calls).toBe(1)
  })

  it('查不到或出错时不写缓存，非法词直接报错', async () => {
    let calls = 0
    const store = createDictStore({ dir, fetchDict: async () => { calls += 1; return null } })
    expect(await store.get('missing')).toBeNull()
    expect(await store.get('missing')).toBeNull()
    expect(calls).toBe(2)
    await expect(store.get('   ')).rejects.toThrow()
  })
})

describe('一键导入释义到笔记', () => {
  it('追加到末尾、跳过已存在的相同行、遵守字数上限', () => {
    expect(appendToNote('', ['adj. 粗糙的', 'n. 草稿'])).toEqual({
      text: 'adj. 粗糙的\nn. 草稿',
      added: 2,
      truncated: false,
    })
    expect(appendToNote('已有笔记  \n', ['adj. 粗糙的', '已有笔记'])).toEqual({
      text: '已有笔记\nadj. 粗糙的',
      added: 1,
      truncated: false,
    })
    expect(appendToNote('12345', ['67890', 'abc'], 12)).toEqual({
      text: '12345\n67890',
      added: 1,
      truncated: true,
    })
  })
})
