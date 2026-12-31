import { handleLogoutPost } from '../../lib/auth.js';

export default function handler(req, res) {
  return handleLogoutPost(req, res);
}
