import { handleVerifyPost } from '../../lib/auth.js';

export default function handler(req, res) {
  return handleVerifyPost(req, res);
}
