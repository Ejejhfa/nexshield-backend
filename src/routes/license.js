import { prisma } from "../models/prisma.js";
import { verifyLicense } from "../middleware/auth.js";
import { generateLicenseKey } from "../utils/crypto.js";
import { broadcastToOwner } from "../websocket/hub.js";
import crypto from "crypto";

export default async function licenseRoutes(app) {
  /**
   * POST /license/validate
   * Called by FiveM server on startup. Validates license and returns config.
   */
  app.post("/validate", {
    config: { rateLimit: { max: 10, timeWindow: "1 minute" } },
  }, async (req, reply) => {
    const licenseKey = req.headers["x-nexshield-license"];
    if (!licenseKey) return reply.code(401).send({ error: "Missing license" });

    const server = await prisma.server.findUnique({
      where: { licenseKey },
      include: { owner: { include: { subscription: true } } },
    });

    if (!server) return reply.code(403).send({ error: "Invalid license key" });
    if (server.status === "SUSPENDED") return reply.code(403).send({ error: "License suspended" });

    const tier = server.owner.subscription?.tier || "BASIC";

    // Update last seen
    await prisma.server.update({
      where: { id: server.id },
      data: { lastSeenAt: new Date(), status: "ACTIVE" },
    });

    const config = getTierConfig(tier);

    return {
      valid: true,
      serverId: server.id,
      serverName: server.name,
      tier,
      config,
      sessionToken: app.jwt.sign(
        { serverId: server.id, ownerId: server.ownerId, tier },
        { expiresIn: "7h" }
      ),
    };
  });

  /**
   * GET /license/config/:serverId
   * Returns current AC configuration for a server.
   */
  app.get("/config/:serverId", {
    preHandler: [verifyLicense],
  }, async (req) => {
    const server = await prisma.server.findUnique({
      where: { id: req.params.serverId },
      include: { owner: { include: { subscription: true } } },
    });
    return getTierConfig(server?.owner?.subscription?.tier || "BASIC");
  });
}

function getTierConfig(tier) {
  const base = {
    detectionModules: {
      noclip: true,
      godmode: true,
      weaponSpawn: true,
      vehicleSpawn: true,
      speedHack: true,
      eventFlood: true,
    },
    thresholds: {
      maxVerticalSpeed: 45,
      maxGroundSpeed: 120,
      maxJumpVelocity: 14,
      eventFloodLimit: 50,
      positionCheckInterval: 200,
    },
    punishments: {
      autoKick: true,
      autoBan: false,
      banDuration: 0,
    },
    screenshotEvidence: false,
    hwidBanning: false,
    globalBanCheck: true,
  };

  if (tier === "PRO" || tier === "ENTERPRISE") {
    base.detectionModules.luaInjector = true;
    base.detectionModules.resourceTamper = true;
    base.detectionModules.superJump = true;
    base.detectionModules.triggerExploit = true;
    base.punishments.autoBan = true;
    base.punishments.banDuration = 24 * 60 * 60; // 24h temp ban
    base.screenshotEvidence = true;
    base.hwidBanning = true;
  }

  if (tier === "ENTERPRISE") {
    base.detectionModules.eventExploit = true;
    base.punishments.banDuration = 0; // permanent
    base.globalBanContribute = true;
  }

  return base;
}
