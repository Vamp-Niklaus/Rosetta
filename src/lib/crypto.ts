/**
 * AES-GCM client-side vault encryption.
 * The server NEVER sees plaintext passwords — only ciphertext blobs.
 */
import { api } from "./api";

const enc = new TextEncoder();
const dec = new TextDecoder();

let sessionKey: CryptoKey | null = null;

function b64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}

function unb64(str: string): Uint8Array<ArrayBuffer> {
  const bin = atob(str);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const SALT = "dev-command-center-vault-v2";

async function deriveKey(passphrase: string): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", enc.encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", salt: enc.encode(SALT), iterations: 150_000, hash: "SHA-256" },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

async function encryptWith(key: CryptoKey, plain: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(plain));
  return `${b64(iv)}:${b64(ct)}`;
}

async function decryptWith(key: CryptoKey, payload: string): Promise<string> {
  const [ivB64, ctB64] = payload.split(":");
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: unb64(ivB64 ?? "") },
    key,
    unb64(ctB64 ?? ""),
  );
  return dec.decode(pt);
}

export function hasKey(): boolean {
  return sessionKey !== null;
}

export async function unlockVault(
  passphrase: string,
  verifierBlob: string | null,
): Promise<{ ok: boolean; verifier?: string }> {
  const key = await deriveKey(passphrase);
  if (verifierBlob) {
    try {
      await decryptWith(key, verifierBlob);
    } catch {
      return { ok: false };
    }
  }
  sessionKey = key;
  if (!verifierBlob) {
    const verifier = await encryptWith(key, "vault-unlocked");
    return { ok: true, verifier };
  }
  return { ok: true };
}

export function lockVault() {
  sessionKey = null;
}

export async function encryptSecret(plain: string): Promise<string> {
  if (!sessionKey) throw new Error("Vault is locked");
  return encryptWith(sessionKey, plain);
}

export async function decryptSecret(payload: string): Promise<string> {
  if (!sessionKey) throw new Error("Vault is locked");
  if (!payload) return "";
  return decryptWith(sessionKey, payload);
}

export async function rekeyVault(
  oldPassphrase: string,
  newPassphrase: string,
  rows: Array<{ id: string; cipher: string }>,
  onProgress?: (done: number, total: number) => void,
): Promise<void> {
  const oldKey = await deriveKey(oldPassphrase);
  const newKey = await deriveKey(newPassphrase);

  if (rows.length > 0) {
    try {
      await decryptWith(oldKey, rows[0].cipher);
    } catch {
      throw new Error("Old passphrase is incorrect");
    }
  }

  const batch: Array<{ id: string; new_cipher: string }> = [];
  for (let i = 0; i < rows.length; i++) {
    const plain = await decryptWith(oldKey, rows[i].cipher);
    const newCipher = await encryptWith(newKey, plain);
    batch.push({ id: rows[i].id, new_cipher: newCipher });
    onProgress?.(i + 1, rows.length);
  }

  await api.vault.rekey(batch);
  sessionKey = newKey;
}
