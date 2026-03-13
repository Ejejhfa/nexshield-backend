import { prisma } from "../models/prisma.js";
import { requireAuth } from "../middleware/auth.js";
import { broadcast } from "../websocket/hub.js";

export default async function banRoutes(app) {
  // GET /bans  — list bans for owned servers
  app.get("/", { preHandler: [requireAuth] }, async (req) => {
    const { page = 1, limit = 50, serverId, type, search } = req.query;
    const servers = await prisma.server.findMany({
      where: { ownerId: req.owner.sub },
      select: { id: true },
    });
    const serverIds = servers.map((s) => s.id);
    if (serverId && !serverIds.includes(serverId)) return { bans: [], total: 0 };

    const where = {
      serverId: { in: serverId ? [serverId] : serverIds },
      ...(type && { type }),
      ...(search && { player: { name: { contains: search, mode: "insensitive" } } }),
    };

    const [bans, total] = await Promise.all([
      prisma.ban.findMany({
        where,
        include: { player: true, server: { select: { name: true } } },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: parseInt(limit),
      }),
      prisma.ban.count({ where }),
    ]);

    return { bans, total, page: parseInt(page), pages: Math.ceil(total / limit) };
  });

  // POST /bans  — create manual ban
  app.post("/", { preHandler: [requireAuth] }, async (req, reply) => {
    const { playerId, serverId, reason, type, duration, hardwareId, isGlobal } = req.body;

    // Verify server ownership
    const server = await prisma.server.findFirst({
      where: { id: serverId, ownerId: req.owner.sub },
    });
    if (!server) return reply.code(403).send({ error: "Server not found" });

    const expiresAt = duration ? new Date(Date.now() + duration * 1000) : null;

    const ban = await prisma.ban.create({
      data: {
        serverId,
        playerId,
        hardwareId,
        reason,
        type: type || "PERMBAN",
        expiresAt,
        isGlobal: isGlobal || false,
        bannedBy: req.owner.sub,
      },
      include: { player: true },
    });

    broadcast(req.owner.sub, "ban:created", {
      id: ban.id,
      playerName: ban.player.name,
      type: ban.type,
      reason,
    });

    return reply.code(201).send(ban);
  });

  // DELETE /bans/:id  — unban
  app.delete("/:id", { preHandler: [requireAuth] }, async (req, reply) => {
    const ban = await prisma.ban.findFirst({
      where: { id: req.params.id, server: { ownerId: req.owner.sub } },
    });
    if (!ban) return reply.code(404).send({ error: "Ban not found" });

    await prisma.ban.delete({ where: { id: ban.id } });
    return { ok: true };
  });
}
