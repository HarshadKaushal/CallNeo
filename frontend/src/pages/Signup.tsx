import { useState } from 'react'
import { api } from '../lib/api'
import type { User } from '../lib/types'
import { useAsyncAction } from '../hooks/useAsyncAction'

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
    <main className="page">
      <h1>CallNeo</h1>
      <p className="hint">Create an account</p>

      <form
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <label>
          name
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="alex"
          />
        </label>

        <label>
          Email
          <input
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="alex@gmail.com"
          />
        </label>

        <label>
          Password
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>

        <label>
          Confirm password
          <input
            type="password"
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
          />
        </label>

        {message && <p className="error">{message}</p>}

        <button type="submit" disabled={busy}>
          Sign up
        </button>
      </form>
      <button type="button" className="link" onClick={onGoToLogin}>
        Have an account? Log in
      </button>
    </main>
  )
}