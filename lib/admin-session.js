// Checks the admin sign-in cookie (sc_admin, set by api/admin-login.js). Same check as in
// api/track.js and api/weekly-report.js; used where a route changes saved data.
const crypto = require('crypto');

function verifySession(req) {
  const secret = process.env.ADMIN_SECRET;
  if (!secret) return false;
  const m = (req.headers.cookie || '').match(/sc_admin=([^;]+)/);
  if (!m) return false;
  const [expStr, sig] = decodeURIComponent(m[1]).split('.');
  if (!expStr || !sig) return false;
  const expected = crypto.createHmac('sha256', secret).update(expStr).digest('hex');
  if (sig.length !== expected.length) return false;
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return false;
  return Number(expStr) > Date.now();
}

module.exports = { verifySession };
