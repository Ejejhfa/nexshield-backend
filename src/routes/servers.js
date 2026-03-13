'use strict';

const { prisma }     = require('../utils/db');
const { createError } = require('../utils/errors');
const { requireAuth } = require('../middleware/auth');
const { generateLicenseKey } = require('../utils/crypto');
const { z } = require('zod');

const createServerSchema = z.object({
  name:        z.string().min(2).max(80),
  description: z.string().max(200).optional(),
});

const updateServerSchema = z.object({
  name:        z.string().min(2).max(80).optional(),
  description: z.string().max(200).optional(),
  config:      z.record(z.any()).optional(),
});

async function serverRoutes(fastify) {
  // All routes require JWT auth
  fastify.addHook('preHandler', requireAuth);

  // GET /api/servers
  fastify.get('/', async (request, reply) => {
    const ownerId = request.user.sub;
    const servers = await prisma.server.findMany({
      where: { ownerId },
      include: {
        _count: { select: { players: true, detections: true, bans: true } }
      },
      orderBy: { createdAt: 'desc' }
    });
    return reply.send({ servers });
  });

  // GET /api/servers/:id
  fastify.get('/:id', async (request, reply) => {
    const server = await prisma.server.findFirst({
      where: { id: request.params.id, ownerId: request.user.sub },
      include: {
        _count: { select: { players: true, detections: true, bans: true } },
        webhooks: true,
      }
    });
    if (!server) throw createError(404, 'Not Found', 'Server not found.');
    // Never expose license key in full — send masked version
    return reply.send({ server: { ...server, licenseKey: maskKey(server.licenseKey) } });
  });

  // GET /api/servers/:id/license - reveal full license key (rate-limited action)
  fastify.get('/:id/license', async (request, reply) => {
    const server = await prisma.server.findFirst({
      where: { id: request.params.id, ownerId: request.user.sub },
    });
    if (!server) throw createError(404, 'Not Found', 'Server not found.');
    return reply.send({ licenseKey: server.licenseKey });
  });

  // POST /api/servers
  fastify.post('/', async (request, reply) => {
    const ownerId  = request.user.sub;
    const owner    = await prisma.owner.findUnique({ where: { id: ownerId }, include: { subscription: true } });
    const existing = await prisma.server.count({ where: { ownerId } });

    // Enforce tier limits
    const limits = { FREE: 0, BASIC: 1, PRO: 5, ENTERPRISE: 999 };
    const limit  = limits[owner.planTier] ?? 0;
    if (existing >= limit) {
      throw createError(403, 'Forbidden', `Your ${owner.planTier} plan allows up to ${limit} server(s). Upgrade to add more.`);
    }

    const body       = createServerSchema.parse(request.body);
    const licenseKey = generateLicenseKey();

    const server = await prisma.server.create({
      data: { ...body, ownerId, licenseKey, config: {} }
    });

    await prisma.auditLog.create({
      data: { ownerId, serverId: server.id, action: 'SERVER_CREATED', actor: ownerId, ipAddress: request.ip }
    });

    return reply.status(201).send({ server: { ...server, licenseKey } });
  });

  // PATCH /api/servers/:id
  fastify.patch('/:id', async (request, reply) => {
    const server = await prisma.server.findFirst({
      where: { id: request.params.id, ownerId: request.user.sub }
    });
    if (!server) throw createError(404, 'Not Found', 'Server not found.');

    const body = updateServerSchema.parse(request.body);
    const updated = await prisma.server.update({
      where: { id: server.id },
      data:  body,
    });

    return reply.send({ server: updated });
  });

  // DELETE /api/servers/:id
  fastify.delete('/:id', async (request, reply) => {
    const server = await prisma.server.findFirst({
      where: { id: request.params.id, ownerId: request.user.sub }
    });
    if (!server) throw createError(404, 'Not Found', 'Server not found.');

    await prisma.server.delete({ where: { id: server.id } });

    await prisma.auditLog.create({
      data: { ownerId: request.user.sub, action: 'SERVER_DELETED', actor: request.user.sub, metadata: { name: server.name } }
    });

    return reply.send({ success: true });
  });

  // POST /api/servers/:id/rotate-key
  fastify.post('/:id/rotate-key', async (request, reply) => {
    const server = await prisma.server.findFirst({
      where: { id: request.params.id, ownerId: request.user.sub }
    });
    if (!server) throw createError(404, 'Not Found', 'Server not found.');

    const licenseKey = generateLicenseKey();
    await prisma.server.update({ where: { id: server.id }, data: { licenseKey, sessionToken: null } });

    // Invalidate Redis cache
    const { redisClient } = require('../utils/redis');
    await redisClient.del(`license:${server.licenseKey}`);

    return reply.send({ licenseKey });
  });
}

function maskKey(key) {
  if (!key) return null;
  return key.substring(0, 8) + '••••••••••••••••' + key.slice(-4);
}

module.exports = serverRoutes;
