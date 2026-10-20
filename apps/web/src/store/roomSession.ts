export interface RoomSession { roomId: string; playerId: string; resumeToken: string; name: string }
const key = 'zhajinhua-room-session'

export function readRoomSession(): RoomSession | undefined {
  try {
    const raw = sessionStorage.getItem(key) ?? localStorage.getItem(key)
    if (!raw) return
    const value = JSON.parse(raw)
    if (['roomId', 'playerId', 'resumeToken', 'name'].every((field) => typeof value?.[field] === 'string' && value[field])) return value
  } catch {}
}

export function saveRoomSession(value: RoomSession) {
  try { sessionStorage.setItem(key, JSON.stringify(value)) } catch {}
  try { localStorage.setItem(key, JSON.stringify(value)) } catch {}
}

export function clearRoomSession() {
  const current = readRoomSession()
  try {
    if (JSON.parse(localStorage.getItem(key) ?? 'null')?.playerId === current?.playerId) localStorage.removeItem(key)
    sessionStorage.setItem(key, 'null')
  } catch {}
}
