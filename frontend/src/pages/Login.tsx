import { useState } from 'react'
import { api } from '../lib/api'
import type { User } from '../lib/types'
import { useAsyncAction } from '../hooks/useAsyncAction'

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
    <main className="page">
      <h1>CallNeo</h1>
      <p className="hint">Log in</p>

      <form
        onSubmit={(event) => {
          event.preventDefault()
          submit()
        }}
      >
        <label>
          Email
          <input
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="example@gmail.com"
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

        {message && <p className="error">{message}</p>}

        <button type="submit" disabled={busy}>
          Log in
        </button>
      </form>

      <button type="button" className="link" onClick={onGoToSignup}>
        Need an account? Sign up
      </button>
    </main>
  )
}
