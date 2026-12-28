import readExcelFile from 'read-excel-file/node'
import { expect, it } from 'vitest'
import { parseSheets } from '../src/lib/csv.ts'

it('reads an .xlsx report: date cells, time cells, text and ₹ values', async () => {
  const { rows, skipped } = parseSheets(await readExcelFile('tests/sample-report.xlsx'))
  expect(skipped).toBe(0)
  expect(rows.map((r) => [r.date, r.hour, r.campaign_name, r.clicks, r.spend, r.sales])).toEqual([
    ['2026-12-01', 9, 'Kitchen Exact', 24, 182.4, 1398],
    ['2026-12-01', 14, 'Kitchen Exact', 10, 80.5, 0],
    ['2026-12-02', 18, 'Phone Covers', 5, 40, 499],
  ])
})
