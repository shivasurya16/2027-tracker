import crypto from 'node:crypto';

export const COOKIE_NAME = 'diary_session';
const DEFAULT_TTL_SECONDS = 60 * 60 * 24; // 24 hours
const MAX_ATTEMPTS = 5;
const ATTEMPT_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes
const MAX_TRACKED_IPS = 1000;
const MAX_REVOKED_JTIS = 5000;

// Persist ephemeral runtime state across hot requests within the same process.
const stateKey = Symbol.for('diary2027.authState');
const state = (globalThis[stateKey] ||= {
  ephemeralSecret: crypto.randomBytes(32),
  envPinCache: { raw: undefined, hash: null },
  claimedPinHash: null, // In-memory first-run PIN hash when env vars are unset
  attemptsByIp: new Map(), // ip -> { count, firstAt, lockedUntil }
  globalAttempts: { count: 0, firstAt: 0, lockedUntil: 0 },
  revokedJtis: new Map(), // jti -> expSec
  diaryStore: null, // Server-side diary data protected by session cookie
});

const PIN_RE = /^\d{4}$/;

function getSigningSecret() {
  const fromEnv = process.env.SESSION_SECRET;
  if (typeof fromEnv === 'string' && fromEnv.trim().length >= 16) {
    return Buffer.from(fromEnv.trim(), 'utf8');
  }
  return state.ephemeralSecret;
}

export function getSessionTtlSeconds() {
  const raw = Number(process.env.SESSION_TTL_SECONDS);
  if (Number.isFinite(raw) && raw >= 60 && raw <= 60 * 60 * 24 * 30) {
    return Math.floor(raw);
  }
  return DEFAULT_TTL_SECONDS;
}

export function isValidPinFormat(pin) {
  return typeof pin === 'string' && PIN_RE.test(pin);
}

/**
 * Hash a 4-digit PIN using Node's built-in scrypt KDF.
 * Format: scrypt$<saltHex>$<derivedHex>
 */
export function hashPin(pin) {
  const salt = crypto.randomBytes(16);
  const derived = crypto.scryptSync(pin, salt, 64, { N: 16384, r: 8, p: 1 });
  return `scrypt$${salt.toString('hex')}$${derived.toString('hex')}`;
}

export function verifyPinHash(pin, storedHash) {
  if (typeof pin !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, saltHex, hashHex] = parts;
  if (!/^[0-9a-f]+$/i.test(saltHex) || !/^[0-9a-f]+$/i.test(hashHex)) return false;
  try {
    const salt = Buffer.from(saltHex, 'hex');
    const expected = Buffer.from(hashHex, 'hex');
    const actual = crypto.scryptSync(pin, salt, expected.length, { N: 16384, r: 8, p: 1 });
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/**
 * Resolve active PIN hash strictly from server-side sources:
 * 1. process.env.TRACKER_PIN_HASH (preferred)
 * 2. process.env.TRACKER_PIN (hashed in memory on first read; never kept plaintext)
 * 3. First-run claimed hash (only when env vars are unset)
 */
export function getConfiguredPinHash() {
  const envHash = (process.env.TRACKER_PIN_HASH || '').trim();
  if (envHash) {
    return { hash: envHash, source: 'env-hash' };
  }
  const envPin = (process.env.TRACKER_PIN || '').trim();
  if (envPin) {
    if (!isValidPinFormat(envPin)) {
      return { hash: null, source: 'env-invalid' };
    }
    if (state.envPinCache.raw !== envPin || !state.envPinCache.hash) {
      state.envPinCache = { raw: envPin, hash: hashPin(envPin) };
    }
    return { hash: state.envPinCache.hash, source: 'env-pin' };
  }
  if (state.claimedPinHash) {
    return { hash: state.claimedPinHash, source: 'claimed' };
  }
  return { hash: null, source: 'unset' };
}

export function isSetupAllowed() {
  const { source } = getConfiguredPinHash();
  return source === 'unset';
}

export function claimInitialPin(pin) {
  const current = getConfiguredPinHash();
  if (current.source === 'env-hash' || current.source === 'env-pin') {
    return { ok: false, status: 403, error: 'PIN_ALREADY_CONFIGURED' };
  }
  if (current.source === 'env-invalid') {
    return { ok: false, status: 500, error: 'INVALID_SERVER_PIN_CONFIG' };
  }
  if (state.claimedPinHash) {
    return { ok: false, status: 409, error: 'PIN_ALREADY_CLAIMED' };
  }
  if (!isValidPinFormat(pin)) {
    return { ok: false, status: 400, error: 'INVALID_PIN_FORMAT' };
  }
  state.claimedPinHash = hashPin(pin);
  return { ok: true };
}

// ---------------------------------------------------------------- cookies & tokens

function base64UrlEncode(buf) {
  return Buffer.from(buf).toString('base64url');
}

function signPayload(encodedPayload) {
  return crypto
    .createHmac('sha256', getSigningSecret())
    .update(encodedPayload)
    .digest('base64url');
}

function pruneRevoked() {
  const nowSec = Math.floor(Date.now() / 1000);
  if (state.revokedJtis.size < MAX_REVOKED_JTIS) return;
  for (const [jti, exp] of state.revokedJtis) {
    if (exp <= nowSec) state.revokedJtis.delete(jti);
  }
  if (state.revokedJtis.size >= MAX_REVOKED_JTIS) {
    const oldest = state.revokedJtis.keys().next().value;
    if (oldest) state.revokedJtis.delete(oldest);
  }
}

export function createSessionToken() {
  const nowSec = Math.floor(Date.now() / 1000);
  const ttl = getSessionTtlSeconds();
  const exp = nowSec + ttl;
  const payload = {
    typ: 'diary-session',
    jti: crypto.randomBytes(16).toString('hex'),
    iat: nowSec,
    exp,
  };
  const encoded = base64UrlEncode(JSON.stringify(payload));
  const sig = signPayload(encoded);
  return {
    token: `${encoded}.${sig}`,
    expiresAt: new Date(exp * 1000).toISOString(),
    ttlSeconds: ttl,
  };
}

export function parseCookies(req) {
  const header = req.headers?.cookie || '';
  const out = Object.create(null);
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function verifySessionToken(token) {
  if (typeof token !== 'string' || !token) return { valid: false, reason: 'missing' };
  const dot = token.indexOf('.');
  if (dot <= 0 || dot !== token.lastIndexOf('.')) return { valid: false, reason: 'invalid' };
  const encoded = token.slice(0, dot);
  const providedSig = token.slice(dot + 1);
  const expectedSig = signPayload(encoded);
  const a = Buffer.from(providedSig, 'utf8');
  const b = Buffer.from(expectedSig, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { valid: false, reason: 'invalid' };
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, reason: 'invalid' };
  }
  if (!payload || payload.typ !== 'diary-session' || typeof payload.exp !== 'number' || typeof payload.jti !== 'string') {
    return { valid: false, reason: 'invalid' };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (payload.exp <= nowSec) {
    return { valid: false, reason: 'expired' };
  }
  if (state.revokedJtis.has(payload.jti)) {
    return { valid: false, reason: 'revoked' };
  }
  return { valid: true, payload, expiresAt: new Date(payload.exp * 1000).toISOString() };
}

export function revokeSessionToken(token) {
  const result = verifySessionToken(token);
  if (!result.valid) return;
  pruneRevoked();
  state.revokedJtis.set(result.payload.jti, result.payload.exp);
}

export function getSessionFromRequest(req) {
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  return verifySessionToken(token);
}

export function buildSessionCookie(token, maxAgeSeconds) {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSeconds}; HttpOnly; Secure; SameSite=None; Partitioned`;
}

export function buildClearSessionCookie() {
  return `${COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=None; Partitioned`;
}

// ---------------------------------------------------------------- CSRF check

export function verifyCsrf(req) {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;

  const origin = req.headers?.origin;
  const host = (req.headers?.['x-forwarded-host'] || req.headers?.host || '').split(',')[0].trim();
  if (origin) {
    if (!host) return false;
    try {
      const parsed = new URL(origin);
      if (parsed.host !== host) return false;
    } catch {
      return false;
    }
    return true;
  }

  // No Origin header (same-origin curl/fetch edge case): require custom header
  const xrw = req.headers?.['x-requested-with'];
  return typeof xrw === 'string' && xrw.toLowerCase() === 'diary-client';
}

// ---------------------------------------------------------------- rate limiting

export function getClientIp(req) {
  const xff = req.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || req.ip || 'unknown';
}

function getFreshBucket(bucket, now) {
  if (!bucket) return { count: 0, firstAt: now, lockedUntil: 0 };
  if (bucket.lockedUntil > now) return bucket;
  if (bucket.lockedUntil > 0 && bucket.lockedUntil <= now) {
    return { count: 0, firstAt: now, lockedUntil: 0 };
  }
  if (now - bucket.firstAt > ATTEMPT_WINDOW_MS) {
    return { count: 0, firstAt: now, lockedUntil: 0 };
  }
  return bucket;
}

export function checkLockout(req) {
  const now = Date.now();
  const ip = getClientIp(req);
  const ipBucket = getFreshBucket(state.attemptsByIp.get(ip), now);
  state.attemptsByIp.set(ip, ipBucket);
  state.globalAttempts = getFreshBucket(state.globalAttempts, now);

  const lockedUntil = Math.max(ipBucket.lockedUntil, state.globalAttempts.lockedUntil);
  if (lockedUntil > now) {
    return {
      lockedOut: true,
      retryAfterSeconds: Math.max(1, Math.ceil((lockedUntil - now) / 1000)),
      lockedOutUntil: new Date(lockedUntil).toISOString(),
    };
  }
  return {
    lockedOut: false,
    remainingAttempts: Math.max(0, MAX_ATTEMPTS - Math.max(ipBucket.count, state.globalAttempts.count)),
  };
}

export function recordFailedAttempt(req) {
  const now = Date.now();
  const ip = getClientIp(req);
  if (state.attemptsByIp.size > MAX_TRACKED_IPS) {
    const oldest = state.attemptsByIp.keys().next().value;
    if (oldest) state.attemptsByIp.delete(oldest);
  }
  const ipBucket = getFreshBucket(state.attemptsByIp.get(ip), now);
  ipBucket.count += 1;
  if (ipBucket.count >= MAX_ATTEMPTS) {
    ipBucket.lockedUntil = now + LOCKOUT_MS;
  }
  state.attemptsByIp.set(ip, ipBucket);

  const g = getFreshBucket(state.globalAttempts, now);
  g.count += 1;
  if (g.count >= MAX_ATTEMPTS) {
    g.lockedUntil = now + LOCKOUT_MS;
  }
  state.globalAttempts = g;

  const lockedUntil = Math.max(ipBucket.lockedUntil, g.lockedUntil);
  if (lockedUntil > now) {
    return {
      lockedOut: true,
      retryAfterSeconds: Math.max(1, Math.ceil((lockedUntil - now) / 1000)),
      lockedOutUntil: new Date(lockedUntil).toISOString(),
      remainingAttempts: 0,
    };
  }
  return {
    lockedOut: false,
    remainingAttempts: Math.max(0, MAX_ATTEMPTS - Math.max(ipBucket.count, g.count)),
  };
}

export function clearFailedAttempts(req) {
  const ip = getClientIp(req);
  state.attemptsByIp.delete(ip);
  state.globalAttempts = { count: 0, firstAt: 0, lockedUntil: 0 };
}

// ---------------------------------------------------------------- response helpers

export function applyNoStoreHeaders(res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  res.setHeader('Pragma', 'no-cache');
}

export function sendJson(res, status, payload, extraHeaders = {}) {
  applyNoStoreHeaders(res);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  for (const [k, v] of Object.entries(extraHeaders)) {
    res.setHeader(k, v);
  }
  res.end(JSON.stringify(payload));
}

export async function readJsonBody(req, maxBytes = 256 * 1024) {
  if (req.body && typeof req.body === 'object') return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return null; }
  }
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        req.destroy();
        reject(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { resolve(null); }
    });
    req.on('error', reject);
  });
}

// ---------------------------------------------------------------- protected diary store

export function getDiaryData() {
  return state.diaryStore;
}

export function isValidDiaryPayload(data) {
  if (!data || typeof data !== 'object') return false;
  if (!Array.isArray(data.habits) || !data.entries || typeof data.entries !== 'object') return false;
  if (data.habits.length > 200) return false;
  const entryKeys = Object.keys(data.entries);
  if (entryKeys.length > 1000) return false;
  for (const h of data.habits) {
    if (!h || typeof h.id !== 'string' || typeof h.name !== 'string' || typeof h.from !== 'string') {
      return false;
    }
  }
  for (const key of entryKeys) {
    const e = data.entries[key];
    if (!e || typeof e.date !== 'string' || !Array.isArray(e.tasks)) {
      return false;
    }
  }
  return true;
}

export function setDiaryData(data) {
  state.diaryStore = {
    habits: data.habits,
    entries: data.entries,
    updatedAt: new Date().toISOString(),
  };
  return state.diaryStore;
}

// ---------------------------------------------------------------- route handlers

export function handleSessionGet(req, res) {
  if (req.method !== 'GET') {
    return sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED' });
  }
  const config = getConfiguredPinHash();
  if (config.source === 'env-invalid') {
    return sendJson(res, 500, { state: 'LOCKED', error: 'INVALID_SERVER_PIN_CONFIG' });
  }

  const session = getSessionFromRequest(req);
  if (session.valid) {
    return sendJson(res, 200, {
      state: 'UNLOCKED',
      expiresAt: session.expiresAt,
      pinSource: config.source,
    });
  }

  const lock = checkLockout(req);
  if (config.source === 'unset') {
    return sendJson(res, 200, {
      state: 'SETUP_REQUIRED',
      setupRequired: true,
    });
  }

  return sendJson(res, 200, {
    state: session.reason === 'expired' ? 'SESSION_EXPIRED' : 'LOCKED',
    lockedOut: lock.lockedOut,
    retryAfterSeconds: lock.retryAfterSeconds || 0,
    lockedOutUntil: lock.lockedOutUntil || null,
    remainingAttempts: lock.remainingAttempts ?? MAX_ATTEMPTS,
  });
}

export async function handleVerifyPost(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED' });
  }
  if (!verifyCsrf(req)) {
    return sendJson(res, 403, { error: 'CSRF_REJECTED' });
  }

  const lock = checkLockout(req);
  if (lock.lockedOut) {
    return sendJson(
      res,
      429,
      {
        state: 'ERROR',
        error: 'LOCKED_OUT',
        retryAfterSeconds: lock.retryAfterSeconds,
        lockedOutUntil: lock.lockedOutUntil,
      },
      { 'Retry-After': String(lock.retryAfterSeconds) }
    );
  }

  const config = getConfiguredPinHash();
  if (config.source === 'unset') {
    return sendJson(res, 409, { state: 'SETUP_REQUIRED', error: 'SETUP_REQUIRED' });
  }
  if (config.source === 'env-invalid' || !config.hash) {
    return sendJson(res, 500, { state: 'ERROR', error: 'INVALID_SERVER_PIN_CONFIG' });
  }

  let body;
  try {
    body = await readJsonBody(req, 4096);
  } catch {
    return sendJson(res, 413, { state: 'ERROR', error: 'PAYLOAD_TOO_LARGE' });
  }
  const pin = body?.pin;
  if (!isValidPinFormat(pin)) {
    return sendJson(res, 400, { state: 'ERROR', error: 'INVALID_PIN_FORMAT' });
  }

  const ok = verifyPinHash(pin, config.hash);
  if (!ok) {
    const after = recordFailedAttempt(req);
    if (after.lockedOut) {
      return sendJson(
        res,
        429,
        {
          state: 'ERROR',
          error: 'LOCKED_OUT',
          retryAfterSeconds: after.retryAfterSeconds,
          lockedOutUntil: after.lockedOutUntil,
          remainingAttempts: 0,
        },
        { 'Retry-After': String(after.retryAfterSeconds) }
      );
    }
    return sendJson(res, 401, {
      state: 'ERROR',
      error: 'INCORRECT_PIN',
      remainingAttempts: after.remainingAttempts,
    });
  }

  clearFailedAttempts(req);
  const { token, expiresAt, ttlSeconds } = createSessionToken();
  return sendJson(
    res,
    200,
    { state: 'UNLOCKED', expiresAt },
    { 'Set-Cookie': buildSessionCookie(token, ttlSeconds) }
  );
}

export async function handleSetupPost(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED' });
  }
  if (!verifyCsrf(req)) {
    return sendJson(res, 403, { error: 'CSRF_REJECTED' });
  }

  if (!isSetupAllowed()) {
    const { source } = getConfiguredPinHash();
    const status = source === 'claimed' ? 409 : source === 'env-invalid' ? 500 : 403;
    return sendJson(res, status, { error: 'SETUP_DISABLED' });
  }

  let body;
  try {
    body = await readJsonBody(req, 4096);
  } catch {
    return sendJson(res, 413, { error: 'PAYLOAD_TOO_LARGE' });
  }
  const pin = body?.pin;
  const confirmPin = body?.confirmPin;
  if (!isValidPinFormat(pin)) {
    return sendJson(res, 400, { error: 'INVALID_PIN_FORMAT' });
  }
  if (confirmPin !== undefined && confirmPin !== pin) {
    return sendJson(res, 400, { error: 'PIN_MISMATCH' });
  }

  const claim = claimInitialPin(pin);
  if (!claim.ok) {
    return sendJson(res, claim.status, { error: claim.error });
  }

  clearFailedAttempts(req);
  const { token, expiresAt, ttlSeconds } = createSessionToken();
  return sendJson(
    res,
    200,
    { state: 'UNLOCKED', expiresAt, ephemeralSetup: true },
    { 'Set-Cookie': buildSessionCookie(token, ttlSeconds) }
  );
}

export function handleLogoutPost(req, res) {
  if (req.method !== 'POST') {
    return sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED' });
  }
  if (!verifyCsrf(req)) {
    return sendJson(res, 403, { error: 'CSRF_REJECTED' });
  }
  const cookies = parseCookies(req);
  const token = cookies[COOKIE_NAME];
  if (token) revokeSessionToken(token);
  return sendJson(
    res,
    200,
    { state: 'LOCKED' },
    { 'Set-Cookie': buildClearSessionCookie() }
  );
}

export async function handleDiaryRoute(req, res) {
  const session = getSessionFromRequest(req);
  if (!session.valid) {
    const code = session.reason === 'expired' ? 'SESSION_EXPIRED' : 'UNAUTHORIZED';
    return sendJson(res, 401, { error: code });
  }

  if (req.method === 'GET') {
    const data = getDiaryData();
    return sendJson(res, 200, { data: data || null });
  }

  if (req.method === 'PUT') {
    if (!verifyCsrf(req)) {
      return sendJson(res, 403, { error: 'CSRF_REJECTED' });
    }
    let body;
    try {
      body = await readJsonBody(req, 512 * 1024);
    } catch {
      return sendJson(res, 413, { error: 'PAYLOAD_TOO_LARGE' });
    }
    if (!isValidDiaryPayload(body)) {
      return sendJson(res, 400, { error: 'INVALID_DIARY_PAYLOAD' });
    }
    const saved = setDiaryData(body);
    return sendJson(res, 200, { ok: true, updatedAt: saved.updatedAt });
  }

  return sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED' });
}
