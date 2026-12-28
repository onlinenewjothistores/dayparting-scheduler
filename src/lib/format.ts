import { TIME_ZONE, istNow } from '../../supabase/functions/_shared/engine.ts'

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 })
const num = new Intl.NumberFormat('en-IN')

export const inr = (n: number | null | undefined) => (n == null ? '—' : money.format(Number(n)))
export const count = (n: number) => num.format(n)
export const pct = (n: number | null) => (n == null ? '—' : `${n.toFixed(1)}%`)
export const acos = (spend: number, sales: number) => (sales > 0 ? (spend / sales) * 100 : null)

export const dateTime = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    timeZone: TIME_ZONE, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })
export const day = (ymd: string) =>
  new Date(`${ymd}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', day: '2-digit', month: 'short', year: 'numeric' })

export const addDays = (ymd: string, n: number) =>
  new Date(Date.parse(`${ymd}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
export const today = () => istNow().date

export const hourLabel = (h: number) => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`
export const timeLabel = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`
}
export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
