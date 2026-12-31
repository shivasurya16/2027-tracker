import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  handleSessionGet,
  handleVerifyPost,
  handleSetupPost,
  handleLogoutPost,
  handleDiaryRoute,
} from './lib/auth.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.disable('x-powered-by');
app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

app.use(express.json({ limit: '512kb' }));

// Authentication & protected diary routes
app.get('/api/auth/session', (req, res) => handleSessionGet(req, res));
app.post('/api/auth/verify', (req, res) => handleVerifyPost(req, res));
app.post('/api/auth/setup', (req, res) => handleSetupPost(req, res));
app.post('/api/auth/logout', (req, res) => handleLogoutPost(req, res));
app.all('/api/diary', (req, res) => handleDiaryRoute(req, res));

// Reject unknown API endpoints with JSON 404
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'NOT_FOUND' });
});

// Do not expose server, backend, config, or metadata files
app.use((req, res, next) => {
  let reqPath;
  try {
    reqPath = decodeURIComponent(req.path);
  } catch {
    return res.status(400).end();
  }
  const normalized = path.posix.normalize(reqPath);
  const blocked =
    normalized === '/server.js' ||
    normalized === '/package.json' ||
    normalized === '/package-lock.json' ||
    normalized === '/metadata.json' ||
    normalized === '/vercel.json' ||
    normalized === '/README.md' ||
    normalized.startsWith('/lib/') ||
    normalized === '/lib' ||
    normalized.startsWith('/scripts/') ||
    normalized === '/scripts' ||
    normalized.startsWith('/node_modules') ||
    normalized.split('/').some((seg) => seg.startsWith('.') && seg !== '.');

  if (blocked) {
    return res.status(404).end();
  }
  next();
});

app.use(express.static(__dirname, { index: 'index.html' }));

app.listen(PORT, HOST, () => {
  console.log(`2027 Progress Diary running at http://${HOST}:${PORT}`);
});
