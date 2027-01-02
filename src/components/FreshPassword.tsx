import type { User } from '@supabase/supabase-js'
import type { ReactNode } from 'react'
import { passwordExpired } from '../../supabase/functions/_shared/account.ts'
import { supabase } from '../lib/supabase.ts'
import LoginCard from './LoginCard.tsx'
import { Notice, Powered } from './ui.tsx'

/** Shows the app only when the password is less than a year old; otherwise asks for a new one. */
export default function FreshPassword({ user, children }: { user: User; children: ReactNode }) {
  if (!passwordExpired(user.app_metadata?.password_changed_at)) return children
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-navy-900 p-4">
      <div className="w-full max-w-md">
        <Notice kind="warn">Set a new password to continue. It is needed once now, and then every 365 days.</Notice>
        <LoginCard username={user.email?.split('@')[0]} />
        <button className="mt-4 w-full cursor-pointer text-sm text-slate-300 underline" onClick={() => supabase.auth.signOut()}>Log out</button>
      </div>
      <Powered className="mt-6 text-slate-300" />
    </div>
  )
}
