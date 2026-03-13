import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import multipart from '@fastify/multipart';
import { Redis } from 'ioredis';

import authRoutes from './routes/auth.js';
import licenseRoutes from './routes/license.js';
import serverRoutes from './routes/servers.js';
import eventRoutes from './routes/events.js';
import banRoutes from './routes/bans.js';
import analyticsRoutes from './routes/analytics.js';
import playerRoutes from './routes/players.js';
import webhookRoutes from './routes/webhooks.js';
import stripeRoutes from './routes/stripe.js';
import wsHandler from './websocket/hub.js';
import { initWorkers } from './jobs/workers.js';
import logger from './utils/logger.js';

const app = Fastify({
  logger: false,
  trustProxy: true,
});

// ── Plugins ────────────────────────────────────────────────────────────────
await app.register(cors, {
  origin: [process.env.DASHBOARD_URL || 'http://localhost:3000'],
  credentials: true,
});

await app.register(jwt, {
  secret: process.env.JWT_SECRET,
});

await app.register(rateLimit, {
  global: true,
  max: 1000,
  timeWindow: '1 minute',
  redis: new Redis(process.env.REDIS_URL),
  keyGenerator: (req) => req.headers['x-server-id'] || req.ip,
});

await app.register(websocket);
await app.register(multipart, { limits: { fileSize: 5 * 1024 * 1024 } }); // 5MB

// ── Auth decorator ─────────────────────────────────────────────────────────
app.decorate('authenticate', async (req, reply) => {
  try {
    await req.jwtVerify();
  } catch (err) {
    reply.code(401).send({ error: 'Unauthorized' });
  }
});

// ── Routes ─────────────────────────────────────────────────────────────────
app.register(authRoutes, { prefix: '/auth' });
app.register(licenseRoutes, { prefix: '/license' });
app.register(serverRoutes, { prefix: '/servers' });
app.register(eventRoutes, { prefix: '/events' });
app.register(banRoutes, { prefix: '/bans' });
app.register(analyticsRoutes, { prefix: '/analytics' });
app.register(playerRoutes, { prefix: '/players' });
app.register(webhookRoutes, { prefix: '/webhooks' });
app.register(stripeRoutes, { prefix: '/stripe' });

// ── WebSocket ──────────────────────────────────────────────────────────────
app.register(async function (app) {
  app.get('/ws', { websocket: true }, wsHandler);
});

// ── Health ─────────────────────────────────────────────────────────────────
app.get('/health', async () => ({ status: 'ok', version: '1.0.0', ts: Date.now() }));

// ── Start ──────────────────────────────────────────────────────────────────
const start = async () => {
  try {
    await initWorkers();
    await app.listen({ port: process.env.PORT || 3001, host: '0.0.0.0' });
    logger.info(`NexShield API running on port ${process.env.PORT || 3001}`);
  } catch (err) {
    logger.error(err);
    process.exit(1);
  }
};

start();
