import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { supabase } from '../lib/supabase.ts'
import ProfileSwitcher from './ProfileSwitcher.tsx'
import Icon, { type IconName } from './Icon.tsx'
import { loadLive, loadLiveElsewhere } from './LivePanel.tsx'
import LiveWarnings from './LiveWarnings.tsx'
import { callFunction } from '../lib/supabase.ts'
import { Powered } from './ui.tsx'

const LINKS: [string, string, IconName][] = [
  ['/', 'Dashboard', 'dashboard'], ['/ads', 'Campaign manager', 'ads'], ['/schedule', 'Bid schedules', 'schedule'],
  ['/keywords', 'Campaign analytics', 'eye'], ['/reports', 'Reports', 'reports'], ['/activity', 'History', 'activity'], ['/settings', 'Settings', 'settings'],
]

export default function Layout({ email }: { email: string }) {
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const user = email.replace('@dayparting.local', '')
  // Wide screens show a narrow icon bar. It opens on mouse over, keyboard focus or a first tap.
  const [rail, setRail] = useState(false)
  const [live, setLive] = useState(0)
  const [elsewhere, setElsewhere] = useState(0)
  const [stopping, setStopping] = useState(false)
  async function liveOff() {
    if (!confirm('Turn LIVE off for ALL campaigns of this profile?\n\nThe original bids are put back on Amazon. Campaigns that a schedule turned off are switched ON again and can spend.')) return
    setStopping(true)
    try { await callFunction('scheduler', { action: 'live-off' }) }
    catch (e) { alert(`Live could not be turned off: ${(e as Error).message}`) }
    setStopping(false)
    window.dispatchEvent(new Event('live-changed'))
  }
  useEffect(() => {
    const read = () => {
      loadLive().then((t) => setLive(t.length), () => {})
      loadLiveElsewhere().then(setElsewhere, () => {})
    }
    read()
    window.addEventListener('live-changed', read)
    return () => window.removeEventListener('live-changed', read)
  }, [pathname])
  const pointer = useRef('mouse')
  const narrow = rail ? '' : 'lg:opacity-0'
  return (
    <div className="min-h-screen">
      {/* Top bar */}
      <header className="sticky top-0 z-40 flex h-14 items-center gap-2 sm:gap-3 bg-navy-900 px-3 text-white sm:px-4">
        <button className="cursor-pointer text-2xl leading-none lg:hidden" onClick={() => setOpen((o) => !o)} aria-label="Open menu">☰</button>
        <span className="rounded-md bg-accent p-1.5 text-navy-900"><Icon name="schedule" className="size-4" /></span>
        <div className="leading-tight">
          <p className="font-bold">Dayparting Scheduler</p>
          <p className="hidden text-xs text-slate-300 sm:block">Sponsored Products</p>
        </div>
        <div className="ml-auto flex items-center gap-1 sm:gap-3">
          <ProfileSwitcher />
          <span className="hidden text-xs text-slate-300 md:block">₹ INR · IST (Asia/Kolkata)</span>
          <span className="hidden text-right leading-tight sm:block" title={email}>
            <span className="block text-[11px] text-slate-300">Signed in as</span>
            <span className="block text-sm font-bold">{user}</span>
          </span>
          <button className="flex cursor-pointer items-center gap-1.5 rounded-sm border border-transparent px-2 py-1.5 text-sm hover:border-white"
            onClick={() => supabase.auth.signOut()}><Icon name="logout" className="size-4" />Log out</button>
        </div>
      </header>
      {/* Secondary bar */}
      <div className="flex flex-wrap items-center gap-2 bg-navy-700 px-3 py-1.5 text-xs text-white sm:px-4">
        {live ? (
          <>
            <span className="badge bg-[#c40000] text-white">LIVE</span>
            {live === 1 ? '1 campaign is' : `${live} campaigns are`} changing on Amazon.
            {elsewhere > 0 && <span className="text-slate-300">{elsewhere} more in your other profile.</span>}
            <button type="button" disabled={stopping} onClick={liveOff}
              className="ml-auto cursor-pointer rounded-md border border-white/60 bg-[#c40000] px-3 py-1 font-bold hover:bg-[#a30000] disabled:opacity-60">
              {stopping ? 'Turning off…' : 'Turn live OFF'}
            </button>
          </>
        ) : (
          <>
            <span className="badge bg-slate-200 text-slate-800">LIVE OFF</span>
            No schedule is changing anything on Amazon{elsewhere > 0 ? ` for this profile. ${elsewhere} live in your other profile keep running.` : '.'}
          </>
        )}
      </div>

      {rail && <div className="fixed inset-x-0 top-[5.5rem] bottom-0 z-20 hidden lg:block lg:pointer-events-none pointer-coarse:pointer-events-auto!" onClick={() => setRail(false)} />}
      {open && <div className="fixed inset-x-0 top-14 bottom-0 z-20 bg-black/50 lg:hidden" onClick={() => setOpen(false)} />}
      <aside
        onPointerEnter={(e) => { if (e.pointerType === 'mouse') setRail(true) }}
        onPointerLeave={(e) => { if (e.pointerType === 'mouse') setRail(false) }}
        onPointerDownCapture={(e) => { pointer.current = e.pointerType }}
        onClickCapture={(e) => {
          if (pointer.current !== 'mouse' && !rail && window.matchMedia('(min-width: 64rem)').matches) {
            e.preventDefault(); e.stopPropagation(); setRail(true)
          }
        }}
        onFocus={(e) => { if (e.target.matches(':focus-visible')) setRail(true) }}
        onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setRail(false) }}
        className={`fixed top-14 bottom-0 left-0 z-30 flex w-56 flex-col overflow-hidden border-r border-[#d5d9d9] bg-white transition-[translate,width] lg:visible lg:top-[5.5rem] lg:translate-x-0 ${rail ? 'lg:shadow-xl' : 'lg:w-14'} ${open ? 'translate-x-0' : 'invisible -translate-x-full'}`}>
        <nav className="flex-1 overflow-x-hidden overflow-y-auto py-2">
          {LINKS.map(([to, label, icon]) => (
            <NavLink key={to} to={to} end title={label} onClick={() => { setOpen(false); if (pointer.current !== 'mouse') setRail(false) }}
              className={({ isActive }) => `flex items-center gap-3 whitespace-nowrap border-l-4 px-4 py-2.5 text-sm ${isActive ? 'border-brand bg-[#edfdff] font-bold text-brand' : 'border-transparent hover:bg-[#f2f3f3]'}`}>
              <span className="flex shrink-0"><Icon name={icon} /></span><span className={narrow}>{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className={`w-56 border-t border-[#d5d9d9] p-4 text-[#565959] ${narrow}`}><Powered /></div>
      </aside>

      <div className="lg:pl-14">
        <main className="mx-auto max-w-7xl p-3 sm:p-5">
          <LiveWarnings />
          <Outlet key={pathname} />
          <footer className="mt-8 border-t border-[#d5d9d9] pt-4 text-center text-[#565959]"><Powered /></footer>
        </main>
      </div>
    </div>
  )
}
