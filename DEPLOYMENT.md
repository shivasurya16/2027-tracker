# 2027 Progress Diary — PIN Authentication & Vercel Deployment

## Server-Side Environment Variables

Configure these strictly on the server (AI Studio **Settings → Secrets**, or Vercel **Project Settings → Environment Variables**). Never prefix them with `VITE_` or `NEXT_PUBLIC_`.

| Variable | Required | Description |
| --- | --- | --- |
| `TRACKER_PIN_HASH` | **Recommended** | `scrypt` hash of your 4-digit PIN (`scrypt$<salt>$<hash>`). Generate with `npm run hash-pin -- 1234`. |
| `TRACKER_PIN` | Optional | Plain 4-digit PIN alternative if you cannot run the hash script. Hashed in memory on startup and never sent to the browser. |
| `SESSION_SECRET` | **Recommended on Vercel** | Random string (at least 16 characters, e.g. `openssl rand -hex 32`) used to sign HTTP-only session cookies consistently across serverless invocations. Falls back to an in-memory random key per process when unset. |
| `SESSION_TTL_SECONDS` | Optional | Session lifetime in seconds. Defaults to `86400` (24 hours). |

## First-Run Preview Behavior

If neither `TRACKER_PIN_HASH` nor `TRACKER_PIN` is set yet, the PIN screen automatically presents a one-time **Create your 4-digit PIN** setup flow after the opening book animation finishes. It hashes the PIN on the server using `scrypt` and locks the setup endpoint immediately once claimed. For production deployments, always set `TRACKER_PIN_HASH` (and `SESSION_SECRET` on Vercel).

## Generating a PIN Hash

```bash
npm run hash-pin -- 4829
```

Paste the printed `scrypt$...` value into `TRACKER_PIN_HASH`.

## Vercel Deployment

The repository includes Vercel-ready serverless endpoints under `/api`:

- `GET /api/auth/session` — checks the HTTP-only session cookie and lockout state
- `POST /api/auth/verify` — verifies the 4-digit PIN with rate limiting (5 attempts / 15-minute lockout)
- `POST /api/auth/setup` — one-time initial PIN setup when no env var is configured
- `POST /api/auth/logout` — revokes the current session and clears the cookie
- `GET / PUT /api/diary` — authenticated diary sync endpoint (rejects unauthenticated requests with `401`)

`vercel.json` sets security headers (`no-store` on `/api/*`, `X-Content-Type-Options: nosniff`) and blocks direct access to `/lib/*`, `/server.js`, `/package.json`, and config files.

## Notes on Persistence

- Existing browser data (`localStorage` key `diary2027` and IndexedDB `little-wins-artifact`) is preserved and never deleted.
- When unlocked, the diary syncs with the authenticated `/api/diary` endpoint.
- In serverless deployments (Vercel), in-memory rate-limit/revocation state and `/api/diary` storage are scoped per warm instance. For durable multi-device cloud storage across cold starts, connect a persistent database such as Firestore, Postgres, or Upstash Redis.
