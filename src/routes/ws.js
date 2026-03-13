'use strict';

const { registerConnection, removeConnection } = require('../websocket/hub');
const { prisma } = require('../utils/db');

async function wsRoutes(fastify) {
  /**
   * WS /ws/dashboard
   * Dashboard clients connect here with ?token=<jwt>
   */
  fastify.get('/dashboard', { websocket: true }, async (connection, request) => {
    const ws = connection.socket;
    let ownerId = null;

    // Authenticate via token query param
    const token = request.query?.token;
    if (!token) {
      ws.send(JSON.stringify({ event: 'error', data: { message: 'Token required' } }));
      return ws.close(1008, 'Token required');
    }

    try {
      const payload = await request.server.jwt.verify(token);
      ownerId = payload.sub;
    } catch {
      ws.send(JSON.stringify({ event: 'error', data: { message: 'Invalid token' } }));
      return ws.close(1008, 'Invalid token');
    }

    registerConnection(ownerId, ws);

    // Send initial status snapshot
    const servers = await prisma.server.findMany({
      where: { ownerId },
      select: { id: true, name: true, status: true, playerCount: true, lastSeen: true }
    });
    ws.send(JSON.stringify({ event: 'init:snapshot', data: { servers }, timestamp: new Date().toISOString() }));

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        // Ping/pong keepalive
        if (msg.event === 'ping') {
          ws.send(JSON.stringify({ event: 'pong', timestamp: new Date().toISOString() }));
        }
      } catch {
        // ignore malformed
      }
    });

    ws.on('close', () => {
      if (ownerId) removeConnection(ownerId, ws);
    });

    ws.on('error', () => {
      if (ownerId) removeConnection(ownerId, ws);
    });
  });
}

module.exports = wsRoutes;
