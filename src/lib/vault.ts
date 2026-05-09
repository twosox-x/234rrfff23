/*
  Vault encryption — Web Crypto API (AES-GCM + PBKDF2)
  Never logs secrets. Never stores plaintext keys.
*/

const ENCODER = new TextEncoder()

function bufToB64(buf: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < buf.byteLength; i++) {
    binary += String.fromCharCode(buf[i])
  }
  return btoa(binary)
}

function b64ToBuf(b64: string): Uint8Array {
  const binary = atob(b64)
  const buf = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    buf[i] = binary.charCodeAt(i)
  }
  return buf
}

async function deriveKey(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    ENCODER.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  )
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: 200_000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
}

async function deriveKeyForExport(password: string, salt: Uint8Array): Promise<CryptoKey> {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    ENCODER.encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  )
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: salt as BufferSource, iterations: 200_000, hash: 'SHA-256' },
    keyMaterial,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  )
}

export interface EncryptedBlob {
  ciphertext: string // base64
  iv: string // base64
  salt: string // base64
}

export async function encryptSecret(plaintext: Uint8Array, password: string): Promise<EncryptedBlob> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const key = await deriveKey(password, salt)
  const encrypted = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, plaintext as BufferSource)
  return {
    ciphertext: bufToB64(new Uint8Array(encrypted)),
    iv: bufToB64(iv),
    salt: bufToB64(salt),
  }
}

export async function decryptSecret(blob: EncryptedBlob, password: string): Promise<Uint8Array> {
  const key = await deriveKey(password, b64ToBuf(blob.salt))
  const decrypted = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64ToBuf(blob.iv) as BufferSource },
    key,
    b64ToBuf(blob.ciphertext) as BufferSource
  )
  return new Uint8Array(decrypted)
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16))
  const key = await deriveKeyForExport(password, salt)
  const exported = await crypto.subtle.exportKey('raw', key)
  return bufToB64(new Uint8Array(exported)) + '.' + bufToB64(salt)
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [hashB64, saltB64] = stored.split('.')
  if (!hashB64 || !saltB64) return false
  const key = await deriveKeyForExport(password, b64ToBuf(saltB64))
  const exported = await crypto.subtle.exportKey('raw', key)
  return bufToB64(new Uint8Array(exported)) === hashB64
}
