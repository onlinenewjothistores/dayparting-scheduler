import type { Session } from '@supabase/supabase-js'
import { StrictMode, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { TWO_STEP } from '../supabase/functions/_shared/account.ts'
import FreshPassword from './components/FreshPassword.tsx'
import Layout from './components/Layout.tsx'
import TwoStep from './components/TwoStep.tsx'
import { Notice, Powered, Spinner } from './components/ui.tsx'
import './index.css'
import { configured, keyIsSecret, supabase } from './lib/supabase.ts'
import Ads from './pages/Ads.tsx'
import Activity from './pages/Activity.tsx'
import Dashboard from './pages/Dashboard.tsx'
import Keywords from './pages/Keywords.tsx'
import Login from './pages/Login.tsx'
import Reports from './pages/Reports.tsx'
import Schedule from './pages/Schedule.tsx'
import Settings from './pages/Settings.tsx'

function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  useEffect(() => {
    if (!configured) return
    supabase.auth.getSession().then(({ data }) => setSession(data.session))
    const { data } = supabase.auth.onAuthStateChange((_e, s) => setSession(s))
    return () => data.subscription.unsubscribe()
  }, [])

  if (!configured)
    return (
      <div className="mx-auto max-w-md p-8">
        <Notice kind="error">
          {keyIsSecret
            ? 'A SECRET key is set as VITE_SUPABASE_PUBLISHABLE_KEY. Replace it with the publishable key, rebuild, and rotate the secret key in Supabase.'
            : 'Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in .env, then rebuild.'}
        </Notice>
        <Powered className="text-center text-slate-500" />
      </div>
    )
  if (session === undefined) return (
    <p className="flex min-h-screen items-center justify-center gap-3 text-sm text-slate-500"><Spinner className="size-6 text-brand" />Loading…</p>
  )

  return (
    <BrowserRouter>
      <Routes>
        {session ? (
          <Route element={TWO_STEP ? <TwoStep key={session.user.id} token={session.access_token}><FreshPassword user={session.user}><Layout email={session.user.email ?? ''} /></FreshPassword></TwoStep> : <FreshPassword user={session.user}><Layout email={session.user.email ?? ''} /></FreshPassword>}>
            <Route index element={<Dashboard />} />
            <Route path="ads" element={<Ads />} />
            <Route path="schedule" element={<Schedule />} />
            <Route path="keywords" element={<Keywords />} />
            <Route path="reports" element={<Reports />} />
            <Route path="activity" element={<Activity />} />
            <Route path="settings" element={<Settings />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Route>
        ) : (
          <Route path="*" element={<Login />} />
        )}
      </Routes>
    </BrowserRouter>
  )
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
