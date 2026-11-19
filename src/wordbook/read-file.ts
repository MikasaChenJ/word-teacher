// 读文件：xlsx / xls / csv / tsv / txt / json → 词条。
// xlsx 解析库只在真正导入时才加载，不拖慢上课页面。
import { ImportError, jsonToTable, parseDelimited, parseTable, pickBestSheet, type ParseResult, type Table } from './parse'

export type ReadResult = {
  /** 用文件名（去掉扩展名）当默认词库名；json 里写了 name 就用它 */
  suggestedName: string
  /** xlsx 里读到词最多的那张表的名字 */
  sheetName: string | null
  result: ParseResult
}

const baseName = (file: string) => file.replace(/\.[^.]+$/, '').trim()
const extOf = (file: string) => file.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] ?? ''

/** 先按 UTF-8 解，出现乱码替换符再试 GBK（国内 Excel 另存的 csv 常是 GBK）。 */
export function decodeText(buffer: ArrayBuffer): string {
  const utf8 = new TextDecoder('utf-8').decode(buffer)
  if (!utf8.includes('�')) return utf8
  try {
    const gbk = new TextDecoder('gbk').decode(buffer)
    const bad = (s: string) => s.split('�').length
    return bad(gbk) < bad(utf8) ? gbk : utf8
  } catch {
    return utf8
  }
}

export async function parseBuffer(fileName: string, buffer: ArrayBuffer): Promise<ReadResult> {
  const ext = extOf(fileName)
  const name = baseName(fileName)

  if (ext === 'xlsx' || ext === 'xls' || ext === 'xlsm') {
    const XLSX = await import('xlsx')
    let workbook
    try {
      workbook = XLSX.read(buffer, { type: 'array' })
    } catch {
      throw new ImportError('这个 Excel 文件打不开，可能已损坏，或者设置了密码。')
    }
    const sheets = workbook.SheetNames.map((sheetName) => ({
      name: sheetName,
      // defval 让空单元格保留成空字符串。不加的话，音标为空的行会整体左移，后面的列全部错位
      rows: (XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[sheetName]!, { header: 1, defval: '', blankrows: false }) as unknown[][]).map(
        (row) => row.map((cell) => String(cell ?? '')),
      ) as Table,
    }))
    const best = pickBestSheet(sheets)
    return { suggestedName: name, sheetName: best.name, result: best.result }
  }

  if (ext === 'csv' || ext === 'tsv' || ext === 'txt') {
    return { suggestedName: name, sheetName: null, result: parseTable(parseDelimited(decodeText(buffer))) }
  }

  if (ext === 'json') {
    let value: unknown
    try {
      value = JSON.parse(decodeText(buffer))
    } catch {
      throw new ImportError('JSON 文件格式不对，无法解析。')
    }
    const { table, name: jsonName } = jsonToTable(value)
    return { suggestedName: jsonName?.trim() || name, sheetName: null, result: parseTable(table) }
  }

  throw new ImportError('不支持这种文件。请用 Excel（.xlsx）、CSV 或 JSON。')
}

export async function readWordbookFile(file: File): Promise<ReadResult> {
  return parseBuffer(file.name, await file.arrayBuffer())
}
