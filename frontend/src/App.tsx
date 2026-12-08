import { useState } from 'react'
import Login from './pages/Login'
import Signup from './pages/Signup'
import Home from './pages/Home'
import Call from './pages/Call'
import './App.css'
import type { Room, User } from './lib/types'
import { createRoom, joinRoomByCode } from './lib/rooms'

type Screen = 'login' | 'signup' | 'home' | 'call'

function App() {
  const [screen, setScreen] = useState<Screen>('login')
  const [user, setUser] = useState<User | null>(null)
  const [room, setRoom] = useState<Room | null>(null)

  function handleAuthSuccess(loggedIn: User) {
    setUser(loggedIn)
    setScreen('home')
  }

  function logout() {
    setUser(null)
    setRoom(null)
    setScreen('login')
  }

  function enterCall(joined: Room) {
    setRoom(joined)
    setScreen('call')
  }

  function leaveCall() {
    setRoom(null)
    setScreen('home')
  }

  async function startCall() {
    if (!user) {
      return
    }
    enterCall(await createRoom(user.id))
  }

  async function joinCall(code: string) {
    if (!user) {
      return
    }
    enterCall(await joinRoomByCode(code, user.id))
  }

  if (screen === 'signup') {
    return (
      <Signup
        onSuccess={handleAuthSuccess}
        onGoToLogin={() => setScreen('login')}
      />
    )
  }

  // not logged in yet: whatever the screen says, show login
  if (screen === 'login' || !user) {
    return (
      <Login
        onSuccess={handleAuthSuccess}
        onGoToSignup={() => setScreen('signup')}
      />
    )
  }

  if (screen === 'call' && room) {
    return <Call room={room} user={user} onLeave={leaveCall} />
  }

  return (
    <Home
      currentUser={user.name}
      onStartCall={startCall}
      onJoinCall={joinCall}
      onLogout={logout}
    />
  )
}

export default App
