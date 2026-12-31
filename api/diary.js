import { handleDiaryRoute } from '../lib/auth.js';

export default function handler(req, res) {
  return handleDiaryRoute(req, res);
}
