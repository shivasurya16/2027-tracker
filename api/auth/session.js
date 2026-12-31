import { handleSessionGet } from '../../lib/auth.js';

export default function handler(req, res) {
  return handleSessionGet(req, res);
}
