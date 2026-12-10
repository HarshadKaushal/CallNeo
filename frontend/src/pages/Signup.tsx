import { useState } from 'react'
import { api } from '../lib/api'
import type { User } from '../lib/types'
import { useAsyncAction } from '../hooks/useAsyncAction'
import { Brand, ErrorAlert } from '../components/icons'

type SignupProps = {
  onSuccess: (user: User) => void
  onGoToLogin: () => void
}

export default function Signup({ onSuccess, onGoToLogin }: SignupProps) {
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [email, setEmail] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const { message, setMessage, busy, run } = useAsyncAction()

  async function submit() {
    if (password.length < 8) {
      setMessage('Password must be of atleast 8 characters')
      return
    }

    if (password !== confirmPassword) {
      setMessage('Passwords do not match')
      return
    }

    await run(async () => {
      const data = await api<{ user: User }>('/auth/signup', { name, email, password })
      onSuccess(data.user)
    })
  }

  return (
    <main className="auth-shell">
      <section className="auth-card card">
        <header className="auth-header">
          <Brand />
          <h1>Create your account</h1>
          <p className="hint">Get set up in under a minute.</p>
        </header>

        <form
          className="auth-form"
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
        >
          <label className="field">
            Name
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Alex"
              autoComplete="name"
            />
          </label>

          <label className="field">
            Email
            <input
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="alex@gmail.com"
              autoComplete="email"
            />
          </label>

          <label className="field">
            Password
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="At least 8 characters"
              autoComplete="new-password"
            />
          </label>

          <label className="field">
            Confirm password
            <input
              type="password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              placeholder="Repeat your password"
              autoComplete="new-password"
            />
          </label>

          {message && <ErrorAlert>{message}</ErrorAlert>}

          <button type="submit" className="btn btn-primary btn-block btn-lg" disabled={busy}>
            {busy ? 'Creating account…' : 'Sign up'}
          </button>
        </form>

        <p className="auth-footer">
          Have an account?{' '}
          <button type="button" className="link" onClick={onGoToLogin}>
            Log in
          </button>
        </p>
      </section>
    </main>
  )
}