import { prisma } from "../models/prisma.js";
import { dispatchWebhook } from "./webhookService.js";
import logger from "../utils/logger.js";

const SEVERITY_ACTIONS = {
  LOW: [],
  MEDIUM: ["log"],
  HIGH: ["log", "kick", "screenshot"],
  CRITICAL: ["log", "kick", "ban", "screenshot", "global_report"],
};

export async function processDetection({ detectionId, serverId, ownerId, playerId, type, severity, playerName, hardwareId }) {
  try {
    const actions = SEVERITY_ACTIONS[severity] || ["log"];

    // Auto-ban logic
    if (actions.includes("ban")) {
      await prisma.ban.create({
        data: {
          serverId,
          playerId,
          hardwareId,
          reason: `Auto-ban: ${type} detected`,
          type: severity === "CRITICAL" ? "PERMBAN" : "TEMPBAN",
          expiresAt: severity === "CRITICAL" ? null : new Date(Date.now() + 24 * 60 * 60 * 1000),
          bannedBy: "NEXSHIELD_AUTO",
        },
      });
      logger.info({ playerId, type }, "Auto-ban issued");
    }

    // Webhook dispatch
    const webhooks = await prisma.webhookConfig.findMany({
      where: { serverId, active: true },
    });

    for (const webhook of webhooks) {
      const events = webhook.events || [];
      if (events.includes("detection:new") || events.includes(`detection:${severity.toLowerCase()}`)) {
        await dispatchWebhook(webhook.url, {
          event: "detection:new",
          timestamp: new Date().toISOString(),
          server: serverId,
          player: playerName,
          type,
          severity,
          detectionId,
        });
      }
    }

    // Count recent detections for escalation
    const recentCount = await prisma.detection.count({
      where: {
        playerId,
        createdAt: { gte: new Date(Date.now() - 10 * 60 * 1000) }, // last 10 mins
      },
    });

    if (recentCount >= 5) {
      logger.warn({ playerId, recentCount }, "Player flagged for repeated violations");
    }
  } catch (err) {
    logger.error({ err, detectionId }, "Error processing detection");
  }
}
