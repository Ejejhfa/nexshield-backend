import crypto from 'crypto';

/**
 * Generate HMAC-SHA256 signature for FiveM request verification.
 * Formula: HMAC(secret, METHOD + PATH + TIMESTAMP + SHA256(body))
 */
export function signRequest({ method, path, timestamp, body, secret }) {
  const bodyHash = crypto.createHash('sha256')
    .update(typeof body === 'string' ? body : JSON.stringify(body))
    .digest('hex');
  const payload = `${method.toUpperCase()}${path}${timestamp}${bodyHash}`;
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

export function verifyRequest({ req, secret }) {
  const timestamp = req.headers['x-nexshield-timestamp'];
  const signature = req.headers['x-nexshield-signature'];
  if (!timestamp || !signature) return false;

  const drift = Math.abs(Date.now() / 1000 - parseInt(timestamp));
  if (drift > (parseInt(process.env.LICENSE_TIMESTAMP_TOLERANCE) || 30)) return false;

  const expected = signRequest({
    method: req.method,
    path: req.url,
    timestamp,
    body: req.body || '',
    secret,
  });

  return crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
}

export function generateLicenseKey() {
  return `NS-${crypto.randomBytes(6).toString('hex').toUpperCase()}-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
}

export function hashPassword(password) {
  return crypto.createHash('sha256').update(password + process.env.JWT_SECRET).digest('hex');
}

export function generateHWIDHash(components) {
  return crypto.createHash('sha256').update(components.join('|')).digest('hex');
}
