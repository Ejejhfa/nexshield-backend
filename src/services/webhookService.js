import axios from "axios";
import logger from "../utils/logger.js";

const SEVERITY_COLORS = {
  LOW: 3447003,
  MEDIUM: 16776960,
  HIGH: 15158332,
  CRITICAL: 16711680,
};

export async function dispatchWebhook(url, payload) {
  try {
    const embed = {
      title: `🚨 NexShield Detection: ${payload.type}`,
      color: SEVERITY_COLORS[payload.severity] || 16711680,
      fields: [
        { name: "Player", value: payload.player || "Unknown", inline: true },
        { name: "Severity", value: payload.severity, inline: true },
        { name: "Server", value: payload.server, inline: true },
        { name: "Detection ID", value: payload.detectionId, inline: false },
      ],
      timestamp: payload.timestamp,
      footer: { text: "NexShield Anti-Cheat" },
    };

    await axios.post(url, { embeds: [embed] }, { timeout: 5000 });
  } catch (err) {
    logger.error({ err, url }, "Webhook dispatch failed");
  }
}
