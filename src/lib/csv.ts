import Papa from 'papaparse'

export interface ReportRow {
  date: string; hour: number | null; campaign_name: string
  impressions: number; clicks: number; spend: number; orders: number; sales: number
}
export interface ParsedReport { rows: ReportRow[]; errors: string[]; skipped: number }

const norm = (h: string) => h.toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim()

const COLUMNS: Record<string, string[]> = {
  date: ['date', 'start date', 'day'],
  hour: ['hour', 'start time', 'time', 'hour of day'],
  campaign_name: ['campaign name', 'campaign', 'campaigns'],
  impressions: ['impressions'],
  clicks: ['clicks'],
  spend: ['spend', 'cost', 'total cost'],
  orders: ['orders', '7 day total orders', '14 day total orders', 'total orders', 'purchases'],
  sales: ['sales', '7 day total sales', '14 day total sales', 'total sales'],
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

function ymd(y: number, m: number, d: number): string | null {
  const t = new Date(Date.UTC(y, m - 1, d))
  if (t.getUTCMonth() !== m - 1 || t.getUTCDate() !== d) return null
  return t.toISOString().slice(0, 10)
}

/** Accepts 2026-12-01, 01/12/2026 (day first), "01 Dec 2026", "Dec 01, 2026". */
export function parseDate(v: string): string | null {
  const s = v.trim()
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/)
  if (m) return ymd(+m[1], +m[2], +m[3])
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/)
  if (m) return ymd(+m[3], +m[2], +m[1])
  m = s.match(/^(\d{1,2})[ -]([A-Za-z]{3})[A-Za-z]*[ -,]+(\d{4})$/)
  if (m) return ymd(+m[3], MONTHS.indexOf(m[2].toLowerCase()) + 1, +m[1])
  m = s.match(/^([A-Za-z]{3})[A-Za-z]*\.? (\d{1,2}),? (\d{4})$/)
  if (m) return ymd(+m[3], MONTHS.indexOf(m[1].toLowerCase()) + 1, +m[2])
  return null
}

/** Accepts 14, 14:00, "14:00 - 15:00", "2 PM". */
export function parseHour(v: string): number | null {
  const s = v.trim().replace(/^\d{4}-\d{2}-\d{2} /, '') // Excel date-time cell
  // Excel stores an unformatted time of day as a fraction of 24 hours.
  if (/^0?\.\d+$/.test(s)) return Math.floor(Number(s) * 24 + 1e-6)
  const m = s.match(/^(\d{1,2})(?::\d{2})?(?::\d{2})?\s*([AaPp])?[Mm]?(?:\s*[-–].*)?$/)
  if (!m) return null
  let h = +m[1]
  if (m[2]) {
    if (h < 1 || h > 12) return null
    h = (h % 12) + (m[2].toLowerCase() === 'p' ? 12 : 0)
  }
  return h <= 23 ? h : null
}

const number = (v: string | undefined) => {
  const s = (v ?? '').replace(/[₹,\s]|INR|Rs\.?/gi, '')
  if (s === '' || s === '-') return 0
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 ? n : NaN
}

/** Text for an Excel cell. Date cells arrive as UTC Date objects. */
export function cellText(v: unknown): string {
  if (v == null) return ''
  if (!(v instanceof Date)) return String(v)
  const [date, time] = new Date(Math.round(v.getTime() / 60000) * 60000).toISOString().slice(0, 16).split('T')
  if (date < '1901') return time // a time-only cell
  return time === '00:00' ? date : `${date} ${time}`
}

export function parseReport(text: string): ParsedReport {
  return parseTable(Papa.parse<string[]>(text.replace(/^\uFEFF/, ''), { skipEmptyLines: 'greedy' }).data)
}

/** Excel workbook: use the first sheet that has the required columns. */
export function parseSheets(sheets: { data: unknown[][] }[]): ParsedReport {
  let first: ParsedReport | undefined
  for (const sheet of sheets) {
    const table = sheet.data.map((r) => r.map(cellText)).filter((r) => r.some((c) => c.trim() !== ''))
    const result = parseTable(table)
    if (result.rows.length) return result
    first ??= result
  }
  return first ?? { rows: [], errors: ['The Excel file is empty.'], skipped: 0 }
}

function parseTable([header, ...body]: string[][]): ParsedReport {
  const index: Record<string, number> = {}
  const heads = (header ?? []).map(norm)
  for (const [key, names] of Object.entries(COLUMNS)) {
    const i = names.map((n) => heads.indexOf(n)).find((i) => i >= 0)
    if (i !== undefined) index[key] = i
  }
  const missing = ['date', 'campaign_name', 'clicks', 'spend'].filter((k) => !(k in index))
  if (missing.length) return { rows: [], skipped: 0, errors: [`Missing column(s): ${missing.join(', ').replace('_', ' ')}.`] }

  // A summary report puts many days of totals on one line; importing it would count them as one day.
  const [from, until] = [heads.indexOf('start date'), heads.indexOf('end date')]
  if (from >= 0 && until >= 0 && body.some((c) => (c[until] ?? '').trim() !== '' &&
      parseDate(c[until] ?? '') !== parseDate(c[from] ?? '')))
    return { rows: [], skipped: 0, errors: ['Start Date and End Date differ, so this is a summary report. Download a daily report (Time unit: Daily) and upload that.'] }

  const merged = new Map<string, ReportRow>()
  const errors: string[] = []
  let skipped = 0
  body.forEach((cells, i) => {
    const get = (k: string) => (k in index ? (cells[index[k]] ?? '').trim() : '')
    const date = parseDate(get('date'))
    const campaign_name = get('campaign_name').slice(0, 200)
    const rawHour = get('hour')
    const hour = rawHour === '' ? null : parseHour(rawHour)
    const values = ['impressions', 'clicks', 'spend', 'orders', 'sales'].map((k) => number(get(k)))
    if (!date || !campaign_name || (rawHour !== '' && hour === null) || values.some(Number.isNaN)) {
      skipped++
      if (errors.length < 5) errors.push(`Line ${i + 2}: unreadable date, hour, campaign or number.`)
      return
    }
    const [impressions, clicks, spend, orders, sales] = values
    const key = `${date}|${hour}|${campaign_name}`
    const row = merged.get(key) ?? { date, hour, campaign_name, impressions: 0, clicks: 0, spend: 0, orders: 0, sales: 0 }
    row.impressions += Math.round(impressions)
    row.clicks += Math.round(clicks)
    row.spend = Math.round((row.spend + spend) * 100) / 100
    row.orders += Math.round(orders)
    row.sales = Math.round((row.sales + sales) * 100) / 100
    merged.set(key, row)
  })
  return { rows: [...merged.values()], errors, skipped }
}

/** Days of a campaign where a row without an hour would replace stored hourly rows. */
export function hourlyClashes(incoming: ReportRow[], storedHourly: { date: string; campaign_name: string }[]): number {
  const stored = new Set(storedHourly.map((r) => `${r.date}|${r.campaign_name}`))
  return new Set(incoming.filter((r) => r.hour == null).map((r) => `${r.date}|${r.campaign_name}`).filter((k) => stored.has(k))).size
}

export const TEMPLATE_CSV = `Date,Hour,Campaign Name,Impressions,Clicks,Spend,Orders,Sales
2026-12-01,9,My Campaign,1200,24,182.40,2,1398.00
2026-12-01,10,My Campaign,950,18,140.00,1,699.00
`
