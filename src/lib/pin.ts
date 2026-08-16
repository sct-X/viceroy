import { getPinRecord, storePinRecord, useSession } from './settings';

function toB64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function fromB64(b64: string): Uint8Array {
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

async function hash(pin: string, salt: Uint8Array): Promise<string> {
  const data = new Uint8Array([...salt, ...new TextEncoder().encode(pin)]);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return toB64(new Uint8Array(digest));
}

export function hasPin(): boolean {
  return getPinRecord() !== null;
}

export async function setPin(pin: string): Promise<void> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  storePinRecord({ saltB64: toB64(salt), hashB64: await hash(pin, salt) });
  useSession.getState().setHasPin(true);
}

export async function verifyPin(pin: string): Promise<boolean> {
  const rec = getPinRecord();
  if (!rec) return true;
  return (await hash(pin, fromB64(rec.saltB64))) === rec.hashB64;
}

export function clearPin(): void {
  storePinRecord(null);
  useSession.getState().setHasPin(false);
  useSession.getState().setLocked(false);
}
