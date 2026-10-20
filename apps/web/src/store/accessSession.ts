const key = 'zhajinhua-access-token'

export function readAccessToken(): string | undefined {
  try { return localStorage.getItem(key) ?? undefined } catch { return undefined }
}

export function saveAccessToken(token: string) {
  try { localStorage.setItem(key, token) } catch {}
}

export function clearAccessToken() {
  try { localStorage.removeItem(key) } catch {}
}
