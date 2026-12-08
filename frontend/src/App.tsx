import { useState } from 'react'
import Login from './pages/Login'
import Signup from './pages/Signup'
import Home from './pages/Home'
import './App.css'
import type { Room, User } from './lib/types'
import { api } from './lib/api'
import Call from './pages/Call'

type Screen = 'login' | 'signup' | 'home' | 'call'

function App() {
  const [screen, setScreen] = useState<Screen>('login')
  const [user, setUser] = useState<User | null>(null)
  const [room, setRoom] = useState<Room | null>(null);

  function handleAuthSuccess(loggedIn: User) {
    setUser(loggedIn)
    setScreen('home')
  }

  function logout() {
    setUser(null)
    setRoom(null)
    setScreen('login')
  }

  function leaveCall(){
    setRoom(null)
    setScreen('home')
  }

  async function startCall() {
    if(!user){
      return
    }

    let lastError: unknown  
    for (let attempt = 0; attempt<3; attempt++){
      const roomCode = Math.random().toString(36).slice(2,8).toUpperCase()
      try{
        const data = await api<{room: Room}>('/rooms', {hostId:user.id,roomCode})
        setRoom(data.room)  
        setScreen('call')
        return
      } catch (error){
        lastError = error
      }
    }
    throw lastError
  }

  async function joinCall(code: string) {
    if(!user){
      return
    }

    const found = await api<{ room: Room }>(`/rooms/code/${encodeURIComponent(code.trim())}`)
    await api(`/rooms/${found.room.id}/join`, { userId: user.id })

    setRoom(found.room)
    setScreen('call')
  }

  if (screen === 'login') {
    return (
      <Login
        onSuccess={handleAuthSuccess}
        onGoToSignup={() => setScreen('signup')}
      />
    )
  }

  if (screen === 'signup') {
    return (
      <Signup
        onSuccess={handleAuthSuccess}
        onGoToLogin={() => setScreen('login')}
      />
    )
  }

  if (screen === 'call' && room && user) {
    return (
      <Call
      room={room}
      user={user}
      onLeave={leaveCall}
      />
    )
  }

  if(!user){
    return(
      <Login
        onSuccess={handleAuthSuccess}
        onGoToSignup={() => setScreen('signup')}
      />
    )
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