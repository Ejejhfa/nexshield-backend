import { prisma } from "../models/prisma.js";
import { requireAuth } from "../middleware/auth.js";

export default async function analyticsRoutes(app) {
  async function getServerIds(ownerId, filterServerId) {
    const servers = await prisma.server.findMany({
      where: { ownerId },
      select: { id: true },
    });
    const ids = servers.map((s) => s.id);
    return filterServerId && ids.includes(filterServerId) ? [filterServerId] : ids;
  }

  // GET /analytics/overview
  app.get("/overview", { preHandler: [requireAuth] }, async (req) => {
    const serverIds = await getServerIds(req.owner.sub, req.query.serverId);
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const [detections24h, activeBans, totalPlayers, servers] = await Promise.all([
      prisma.detection.count({ where: { serverId: { in: serverIds }, createdAt: { gte: since24h } } }),
      prisma.ban.count({
        where: {
          serverId: { in: serverIds },
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        },
      }),
      prisma.player.count({ where: { serverId: { in: serverIds } } }),
      prisma.server.findMany({
        where: { id: { in: serverIds } },
        select: { id: true, name: true, playerCount: true, status: true, lastSeenAt: true },
      }),
    ]);

    return { detections24h, activeBans, totalPlayers, servers };
  });

  // GET /analytics/detections/timeline
  app.get("/detections/timeline", { preHandler: [requireAuth] }, async (req) => {
    const serverIds = await getServerIds(req.owner.sub, req.query.serverId);
    const days = parseInt(req.query.days) || 7;
    const since = new Date(Date.now() - days * 24 * 60 * 60 * 1000);

    const detections = await prisma.$queryRaw`
      SELECT DATE_TRUNC('day', "createdAt") as date, COUNT(*) as count, severity
      FROM "Detection"
      WHERE "serverId" = ANY(${serverIds}::uuid[])
        AND "createdAt" >= ${since}
      GROUP BY 1, severity
      ORDER BY 1
    `;

    return { timeline: detections };
  });

  // GET /analytics/detections/by-type
  app.get("/detections/by-type", { preHandler: [requireAuth] }, async (req) => {
    const serverIds = await getServerIds(req.owner.sub, req.query.serverId);
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    const byType = await prisma.detection.groupBy({
      by: ["type"],
      where: { serverId: { in: serverIds }, createdAt: { gte: since } },
      _count: { type: true },
      orderBy: { _count: { type: "desc" } },
    });

    return { byType };
  });

  // GET /analytics/players/top-violators
  app.get("/players/top-violators", { preHandler: [requireAuth] }, async (req) => {
    const serverIds = await getServerIds(req.owner.sub, req.query.serverId);

    const violators = await prisma.detection.groupBy({
      by: ["playerId"],
      where: { serverId: { in: serverIds } },
      _count: { playerId: true },
      orderBy: { _count: { playerId: "desc" } },
      take: 10,
    });

    const playerIds = violators.map((v) => v.playerId);
    const players = await prisma.player.findMany({ where: { id: { in: playerIds } } });
    const playerMap = Object.fromEntries(players.map((p) => [p.id, p]));

    return {
      violators: violators.map((v) => ({
        player: playerMap[v.playerId],
        detectionCount: v._count.playerId,
      })),
    };
  });
}
