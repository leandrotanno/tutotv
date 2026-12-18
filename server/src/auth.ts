import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export const PIN_REGEX = /^\d{4}$/;
export const TOKEN_TTL_MS = 30 * 24 * 3600 * 1000;
export const RATE_LIMIT_MAX = 5;
export const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;

const SCRYPT_KEYLEN = 32;

export function hashPin(pin: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, SCRYPT_KEYLEN);
  return `scrypt$${salt.toString("hex")}$${hash.toString("hex")}`;
}

export function verifyPinHash(pin: string, stored: string): boolean {
  const [scheme, saltHex, hashHex] = stored.split("$");
  if (scheme !== "scrypt" || !saltHex || !hashHex) return false;
  try {
    const expected = Buffer.from(hashHex, "hex");
    const actual = scryptSync(pin, Buffer.from(saltHex, "hex"), expected.length);
    return expected.length === actual.length && timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

/** Comparação em tempo constante entre o PIN informado e o PIN do ambiente. */
export function verifyPlainPin(pin: string, expected: string): boolean {
  const a = createHash("sha256").update(pin).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

const b64 = (buf: Buffer | string) => Buffer.from(buf).toString("base64url");

export function signToken(secret: string, nowMs: number): string {
  const payload = b64(JSON.stringify({ exp: nowMs + TOKEN_TTL_MS }));
  const sig = createHmac("sha256", secret).update(payload).digest();
  return `${payload}.${b64(sig)}`;
}

export function verifyToken(secret: string | undefined, token: string | undefined, nowMs: number): boolean {
  if (!secret || !token) return false;
  const [payload, sig, extra] = token.split(".");
  if (!payload || !sig || extra !== undefined) return false;
  const expected = createHmac("sha256", secret).update(payload).digest();
  let given: Buffer;
  try {
    given = Buffer.from(sig, "base64url");
  } catch {
    return false;
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return false;
  try {
    const { exp } = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { exp?: unknown };
    return typeof exp === "number" && nowMs < exp;
  } catch {
    return false;
  }
}

/** Limita falhas: 5 por janela de 15 min por chave (IP + escopo). */
export class RateLimiter {
  private hits = new Map<string, number[]>();

  constructor(
    private readonly max = RATE_LIMIT_MAX,
    private readonly windowMs = RATE_LIMIT_WINDOW_MS,
  ) {}

  private recent(key: string, nowMs: number): number[] {
    const list = (this.hits.get(key) ?? []).filter((t) => nowMs - t < this.windowMs);
    if (list.length > 0) this.hits.set(key, list);
    else this.hits.delete(key);
    return list;
  }

  isBlocked(key: string, nowMs: number): boolean {
    return this.recent(key, nowMs).length >= this.max;
  }

  recordFailure(key: string, nowMs: number): void {
    const list = this.recent(key, nowMs);
    list.push(nowMs);
    this.hits.set(key, list);
    if (this.hits.size > 5000) {
      for (const k of [...this.hits.keys()]) this.recent(k, nowMs);
    }
  }
}

export function bearerToken(header: string | undefined): string | undefined {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? "");
  return m?.[1];
}
