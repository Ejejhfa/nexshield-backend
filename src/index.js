'use strict';

require('dotenv').config();
const Fastify = require('fastify');
const { logger } = require('./utils/logger');

const app = Fastify({
  logger: false,
  trustProxy: true,
});

async function buildApp() {
  // ── Plugins ──────────────────────────────────────────────────────────────
  await app.register(require('@fastify/cors'), {
    origin: process.env.ALLOWED_ORIGINS?.split(',') || ['http://localhost:3000'],
    credentials: true,
  });

  await app.register(require('@fastify/jwt'), {
    secret: {
      private: process.env.JWT_PRIVATE_KEY,
      public: process.env.JWT_PUBLIC_KEY,
    },
    sign: { algorithm: 'RS256', expiresIn: '15m' },
  });

  await app.register(require('@fastify/rate-limit'), {
    global: true,
    max: 1000,
    timeWindow: '1 minute',
    redis: require('./utils/redis').redisClient,
    keyGenerator: (request) => request.ip,
    errorResponseBuilder: () => ({
      statusCode: 429,
      error: 'Too Many Requests',
      message: 'Rate limit exceeded. Please slow down.',
    }),
  });

  await app.register(require('@fastify/multipart'), {
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB max screenshot
  });

  await app.register(require('@fastify/websocket'));

  // ── Routes ───────────────────────────────────────────────────────────────
  await app.register(require('./routes/auth'),       { prefix: '/api/auth' });
  await app.register(require('./routes/servers'),    { prefix: '/api/servers' });
  await app.register(require('./routes/license'),    { prefix: '/api/license' });
  await app.register(require('./routes/events'),     { prefix: '/api/events' });
  await app.register(require('./routes/detections'), { prefix: '/api/detections' });
  await app.register(require('./routes/bans'),       { prefix: '/api/bans' });
  await app.register(require('./routes/analytics'),  { prefix: '/api/analytics' });
  await app.register(require('./routes/webhooks'),   { prefix: '/api/webhooks' });
  await app.register(require('./routes/stripe'),     { prefix: '/api/stripe' });
  await app.register(require('./routes/ws'),         { prefix: '/ws' });

  // ── Health ────────────────────────────────────────────────────────────────
  app.get('/health', async () => ({
    status: 'ok',
    version: process.env.npm_package_version || '1.0.0',
    timestamp: new Date().toISOString(),
  }));

  // ── Global error handler ──────────────────────────────────────────────────
  app.setErrorHandler((error, request, reply) => {
    logger.error({ err: error, url: request.url, method: request.method });
    if (error.validation) {
      return reply.status(400).send({ statusCode: 400, error: 'Validation Error', message: error.message });
    }
    if (error.statusCode) {
      return reply.status(error.statusCode).send({ statusCode: error.statusCode, error: error.name, message: error.message });
    }
    return reply.status(500).send({ statusCode: 500, error: 'Internal Server Error', message: 'An unexpected error occurred.' });
  });

  return app;
}

async function start() {
  try {
    const server = await buildApp();
    const port = parseInt(process.env.PORT || '4000');
    const host = process.env.HOST || '0.0.0.0';
    await server.listen({ port, host });
    logger.info(`🛡️  NexShield API running on ${host}:${port}`);
    require('./jobs/worker').startWorkers();
  } catch (err) {
    logger.error(err);
    process.exit(1);
  }
}

start();
