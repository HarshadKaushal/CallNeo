import { useState } from 'react'
import { api } from '../lib/api'
import type { User } from '../lib/types'
import { useAsyncAction } from '../hooks/useAsyncAction'
import { Brand, ErrorAlert } from '../components/icons'

type LoginProps = {
  onSuccess: (user: User) => void
  onGoToSignup: () => void
}

export default function Login({ onSuccess, onGoToSignup }: LoginProps) {
  const [email, setEmail] = useState<string>('')
  const [password, setPassword] = useState('')
  const { message, busy, run } = useAsyncAction()

  async function submit() {
    await run(async () => {
      const data = await api<{ user: User }>('/auth/login', { email, password })
      onSuccess(data.user)
    })
  }

  return (
    <main className="auth-shell">
      <section className="auth-card card">
        <header className="auth-header">
          <Brand />
          <h1>Welcome back</h1>
          <p className="hint">Log in to start or join a call.</p>
        </header>

        <form
          className="auth-form"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <label className="field">
            Email
            <input
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="example@gmail.com"
              autoComplete="email"
            />
          </label>

          <label className="field">
            Password
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="••••••••"
              autoComplete="current-password"
            />
          </label>

          {message && <ErrorAlert>{message}</ErrorAlert>}

          <button type="submit" className="btn btn-primary btn-block btn-lg" disabled={busy}>
            {busy ? 'Logging in…' : 'Log in'}
          </button>
        </form>

        <p className="auth-footer">
          Need an account?{' '}
          <button type="button" className="link" onClick={onGoToSignup}>
            Sign up
          </button>
        </p>
      </section>
    </main>
  )
}
