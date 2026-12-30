import { useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { supabase } from '../lib/supabase.ts'
import ProfileSwitcher from './ProfileSwitcher.tsx'
import Icon, { type IconName } from './Icon.tsx'
import { Powered } from './ui.tsx'

const LINKS: [string, string, IconName][] = [
  ['/', 'Dashboard', 'dashboard'], ['/ads', 'Campaign manager', 'ads'], ['/schedule', 'Bid schedules', 'schedule'],
  ['/reports', 'Reports', 'reports'], ['/activity', 'History', 'activity'], ['/settings', 'Settings', 'settings'],
]

export default function Layout({ email }: { email: string }) {
  const [open, setOpen] = useState(false)
  const { pathname } = useLocation()
  const user = email.replace('@dayparting.local', '')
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
        <span className="badge bg-accent text-navy-900">Simulation</span>
        Bid schedules do not change live bids on Amazon.
      </div>

      {open && <div className="fixed inset-x-0 top-14 bottom-0 z-20 bg-black/50 lg:hidden" onClick={() => setOpen(false)} />}
      <aside className={`fixed top-14 bottom-0 left-0 z-30 flex w-56 flex-col border-r border-[#d5d9d9] bg-white transition-transform lg:visible lg:top-[5.5rem] lg:translate-x-0 ${open ? 'translate-x-0' : 'invisible -translate-x-full'}`}>
        <nav className="flex-1 overflow-y-auto py-2">
          {LINKS.map(([to, label, icon]) => (
            <NavLink key={to} to={to} end onClick={() => setOpen(false)}
              className={({ isActive }) => `flex items-center gap-3 border-l-4 px-4 py-2.5 text-sm ${isActive ? 'border-brand bg-[#edfdff] font-bold text-brand' : 'border-transparent hover:bg-[#f2f3f3]'}`}>
              <Icon name={icon} />{label}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-[#d5d9d9] p-4 text-[#565959]"><Powered /></div>
      </aside>

      <div className="lg:pl-56">
        <main className="mx-auto max-w-7xl p-3 sm:p-5">
          <Outlet key={pathname} />
          <footer className="mt-8 border-t border-[#d5d9d9] pt-4 text-center text-[#565959]"><Powered /></footer>
        </main>
      </div>
    </div>
  )
}
