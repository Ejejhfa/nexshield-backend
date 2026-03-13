import { prisma } from "../models/prisma.js";
import { verifyLicense } from "../middleware/auth.js";
import { detectionQueue, screenshotQueue } from "../jobs/queues.js";
import { broadcast } from "../websocket/hub.js";

export default async function eventRoutes(app) {
  /**
   * POST /events/detection
   * FiveM server reports a detection. Queued for async processing.
   */
  app.post("/detection", {
    preHandler: [verifyLicense],
    config: { rateLimit: { max: 300, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const { playerId, type, severity, description, rawData, playerName, steamId, hardwareId } = req.body;
    const { id: serverId, ownerId } = req.server;

    // Upsert player
    const player = await prisma.player.upsert({
      where: { serverId_steamId: { serverId, steamId } },
      update: { name: playerName, hardwareId, lastSeen: new Date() },
      create: { serverId, steamId, license: steamId, hardwareId, name: playerName, ip: req.ip },
    });

    // Create detection record
    const detection = await prisma.detection.create({
      data: {
        serverId,
        playerId: player.id,
        type,
        severity: severity || "MEDIUM",
        description,
        rawData,
      },
    });

    // Queue async processing (webhooks, bans, analytics)
    await detectionQueue.add("process", {
      detectionId: detection.id,
      serverId,
      ownerId,
      playerId: player.id,
      type,
      severity,
      playerName,
      hardwareId,
    });

    // Real-time broadcast to dashboard
    broadcast(ownerId, "detection:new", {
      id: detection.id,
      serverId,
      playerName,
      type,
      severity,
      timestamp: new Date().toISOString(),
    });

    return reply.code(201).send({ ok: true, detectionId: detection.id });
  });

  /**
   * POST /events/heartbeat
   * FiveM server alive ping with player count.
   */
  app.post("/heartbeat", {
    preHandler: [verifyLicense],
    config: { rateLimit: { max: 120, timeWindow: "1 minute" } },
  }, async (req) => {
    const { playerCount = 0 } = req.body;
    const { id: serverId, ownerId } = req.server;

    await prisma.server.update({
      where: { id: serverId },
      data: { lastSeenAt: new Date(), playerCount },
    });

    broadcast(ownerId, "server:status", { serverId, playerCount, online: true });
    return { ok: true };
  });

  /**
   * POST /events/screenshot  (multipart)
   * FiveM server uploads screenshot evidence.
   */
  app.post("/screenshot", {
    preHandler: [verifyLicense],
    config: { rateLimit: { max: 60, timeWindow: "1 hour" } },
  }, async (req, reply) => {
    const data = await req.file();
    const detectionId = req.headers["x-detection-id"];
    if (!detectionId || !data) return reply.code(400).send({ error: "Missing data" });

    await screenshotQueue.add("upload", {
      detectionId,
      serverId: req.server.id,
      filename: data.filename,
      mimetype: data.mimetype,
      buffer: await data.toBuffer(),
    });

    return { ok: true };
  });

  /**
   * POST /events/player-connect
   * Check bans on player connect.
   */
  app.post("/player-connect", {
    preHandler: [verifyLicense],
  }, async (req) => {
    const { steamId, hardwareId, playerName } = req.body;
    const { id: serverId } = req.server;

    // Check active bans
    const player = await prisma.player.findFirst({ where: { serverId, steamId } });
    if (player) {
      const ban = await prisma.ban.findFirst({
        where: {
          playerId: player.id,
          OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
        },
      });
      if (ban) return { allow: false, reason: ban.reason, type: ban.type };
    }

    // Check HWID ban
    if (hardwareId) {
      const hwidBan = await prisma.ban.findFirst({
        where: { hardwareId, type: "HWBAN" },
      });
      if (hwidBan) return { allow: false, reason: hwidBan.reason, type: "HWBAN" };

      // Global ban check
      const globalBan = await prisma.globalBan.findFirst({
        where: { OR: [{ hardwareId }, { steamId }], confirmed: true },
      });
      if (globalBan) return { allow: false, reason: `Global ban: ${globalBan.reason}`, type: "GLOBAL" };
    }

    return { allow: true };
  });
}
