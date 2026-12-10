import { useState } from 'react'
import { useAsyncAction } from '../hooks/useAsyncAction'
import { Brand, ErrorAlert, KeyboardIcon, LogOutIcon, VideoIcon } from '../components/icons'

type HomeProps = {
  currentUser: string
  onStartCall: () => Promise<void>
  onJoinCall: (code: string) => Promise<void>
  onLogout: () => void
}
export default function Home({
  currentUser,
  onStartCall,
  onJoinCall,
  onLogout,
}: HomeProps) {
  const [roomCode, setRoomCode] = useState('')
  const { message, setMessage, busy, run } = useAsyncAction()

  async function start() {
    await run(() => onStartCall())
  }

  async function join() {
    if (roomCode.trim() === '') {
      setMessage('Type a room code')
      return
    }
    await run(() => onJoinCall(roomCode))
  }

  return (
    <div className="app-shell">
      <header className="topbar">
        <Brand />
        <div className="topbar-right">
          <span className="user-chip">
            <span className="avatar" aria-hidden="true">
              {currentUser.charAt(0)}
            </span>
            <span className="name">{currentUser}</span>
          </span>
          <button type="button" className="btn btn-ghost" onClick={onLogout}>
            <LogOutIcon size={16} />
            Log out
          </button>
        </div>
      </header>

      <main className="home-main">
        <section className="home-hero">
          <h1>Hi {currentUser} 👋</h1>
          <p className="hint">
            Start a new room and share the code, or join one with a code someone sent you.
          </p>
        </section>

        {message && <ErrorAlert>{message}</ErrorAlert>}

        <div className="home-grid">
          <section className="card action-card">
            <span className="action-icon">
              <VideoIcon size={22} />
            </span>
            <div className="text">
              <h2>New call</h2>
              <p className="hint">Create a room instantly and invite others with its code.</p>
            </div>
            <button
              type="button"
              className="btn btn-primary btn-lg btn-block"
              onClick={start}
              disabled={busy}
            >
              <VideoIcon size={18} />
              New call
            </button>
          </section>

          <section className="card action-card">
            <span className="action-icon">
              <KeyboardIcon size={22} />
            </span>
            <div className="text">
              <h2>Join a room</h2>
              <p className="hint">Enter the room code you were given.</p>
            </div>
            <div className="join-row">
              <input
                value={roomCode}
                onChange={(event) => setRoomCode(event.target.value)}
                placeholder="AB12CD"
                aria-label="Room code"
              />
              <button
                type="button"
                className="btn btn-secondary btn-lg"
                onClick={join}
                disabled={busy}
              >
                Join
              </button>
            </div>
          </section>
        </div>
      </main>
    </div>
  )
}