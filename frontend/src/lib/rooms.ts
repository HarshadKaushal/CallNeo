import { api } from './api'
import type { Room } from './types'

// room codes are random, so retry a few times in case one is already taken
export async function createRoom(hostId: string): Promise<Room> {
  let lastError: unknown
  for (let attempt = 0; attempt < 3; attempt++) {
    const roomCode = Math.random().toString(36).slice(2, 8).toUpperCase()
    try {
      const data = await api<{ room: Room }>('/rooms', { hostId, roomCode })
      return data.room
    } catch (error) {
      lastError = error
    }
  }
  throw lastError
}

// looks the room up by its code, then registers the user as a participant
export async function joinRoomByCode(code: string, userId: string): Promise<Room> {
  const found = await api<{ room: Room }>(`/rooms/code/${encodeURIComponent(code.trim())}`)
  await api(`/rooms/${found.room.id}/join`, { userId })
  return found.room
}
