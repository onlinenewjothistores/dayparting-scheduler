const PATHS = {
  dashboard: 'M3 3h8v10H3zM13 3h8v6h-8zM13 11h8v10h-8zM3 15h8v6H3z',
  ads: 'M3 11l15-6v14L3 13zM7 14v5h3v-4M21 9v6',
  schedule: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M12 7v5l3 3',
  reports: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  activity: 'M3 12h4l3 8 4-16 3 8h4',
  settings: 'M4 6h10M18 6h2M4 12h2M10 12h10M4 18h12M16 4v4M8 10v4M18 16v4',
  clicks: 'M5 3l14 7-6 2-2 6z',
  spend: 'M6 5h12M6 9h12M9 5c7 0 7 8 0 8H7l8 7',
  orders: 'M5 8h14l-1 12H6zM9 8a3 3 0 0 1 6 0',
  sales: 'M3 17l6-6 4 4 8-8M15 7h6v6',
  percent: 'M19 5L5 19M7.5 5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M16.5 14a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5',
  logout: 'M10 4H5v16h5M15 8l4 4-4 4M19 12H9',
  plus: 'M12 5v14M5 12h14',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6',
  eyeOff: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6M4 4l16 16',
}
export type IconName = keyof typeof PATHS

export default function Icon({ name, className = 'size-5' }: { name: IconName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={`shrink-0 ${className}`} fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  )
}
