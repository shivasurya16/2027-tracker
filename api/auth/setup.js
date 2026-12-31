import { handleSetupPost } from '../../lib/auth.js';

export default function handler(req, res) {
  return handleSetupPost(req, res);
}
