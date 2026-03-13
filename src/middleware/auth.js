import { prisma } from '../models/prisma.js';
import { Redis } from 'ioredis';
import { verifyRequest } from '../utils/crypto.js';

const redis = new Redis(process.env.REDIS_URL);

/**
 * Middleware: Verify FiveM server requests via HMAC signature + license key.
 */
export async function verifyLicense(req, reply) {
  const licenseKey = req.headers['x-nexshield-license'];
  if (!licenseKey) {
    return reply.code(401).send({ error: 'Missing license key' });
  }

  // Redis cache: avoid DB hit on every heartbeat
  let serverData = await redis.get(`license:${licenseKey}`);
  if (!serverData) {
    const server = await prisma.server.findUnique({
      where: { licenseKey },
      include: { owner: { include: { subscription: true } } },
    });
    if (!server || server.status === 'SUSPENDED') {
      return reply.code(403).send({ error: 'Invalid or suspended license' });
    }
    serverData = JSON.stringify({
      id: server.id,
      secret: server.licenseSecret,
      tier: server.owner.subscription?.tier || 'BASIC',
      ownerId: server.ownerId,
    });
    await redis.setex(`license:${licenseKey}`, 60, serverData); // 60s TTL
  }

  const parsed = JSON.parse(serverData);

  // Verify HMAC signature
  if (!verifyRequest({ req, secret: parsed.secret })) {
    return reply.code(401).send({ error: 'Invalid request signature' });
  }

  req.server = parsed;
}

/**
 * Middleware: Verify JWT for dashboard users.
 */
export async function requireAuth(req, reply) {
  try {
    await req.jwtVerify();
    req.owner = req.user;
  } catch {
    reply.code(401).send({ error: 'Unauthorized' });
  }
}

/**
 * Middleware: Check subscription tier for feature gating.
 */
export function requireTier(minTier) {
  const tiers = { BASIC: 0, PRO: 1, ENTERPRISE: 2 };
  return async (req, reply) => {
    const currentTier = req.owner?.tier || req.server?.tier || 'BASIC';
    if (tiers[currentTier] < tiers[minTier]) {
      return reply.code(402).send({
        error: `This feature requires ${minTier} plan or higher`,
        upgrade: true,
      });
    }
  };
}
