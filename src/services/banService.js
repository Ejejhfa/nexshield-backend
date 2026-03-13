'use strict';

const { prisma }     = require('../utils/db');
const { redisClient } = require('../utils/redis');

/**
 * Check if a player is banned (by license, steamId, or hardwareId)
 */
async function checkPlayerBan(serverId, license, steamId, hardwareId) {
  const now = new Date();

  // Cache key for ban checks
  const cacheKey = `bancheck:${serverId}:${license}`;
  const cached   = await redisClient.get(cacheKey);
  if (cached) return JSON.parse(cached);

  // 1. Check direct ban by license
  if (license) {
    const ban = await prisma.ban.findFirst({
      where: {
        serverId,
        player:   { license },
        active:   true,
        OR: [
          { expiresAt: null },
          { expiresAt: { gt: now } },
        ]
      }
    });
    if (ban) {
      const result = { banned: true, reason: ban.reason, type: ban.type, expiresAt: ban.expiresAt };
      await redisClient.setex(cacheKey, 30, JSON.stringify(result));
      return result;
    }
  }

  // 2. Check global ban by steamId
  if (steamId) {
    const globalBan = await prisma.globalBanRecord.findFirst({
      where: { steamId, confirmed: true }
    });
    if (globalBan) {
      const result = { banned: true, reason: `[GLOBAL] ${globalBan.reason}`, type: 'GLOBAL_BAN' };
      await redisClient.setex(cacheKey, 30, JSON.stringify(result));
      return result;
    }
  }

  // 3. Check hardware ban
  if (hardwareId) {
    const hwBan = await prisma.hardwareBan.findFirst({
      where: {
        hardwareId,
        OR: [{ isGlobal: true }, { serverId }],
      }
    });
    if (hwBan) {
      const result = { banned: true, reason: hwBan.reason, type: 'HARDWARE_BAN' };
      await redisClient.setex(cacheKey, 30, JSON.stringify(result));
      return result;
    }
  }

  const result = { banned: false };
  await redisClient.setex(cacheKey, 30, JSON.stringify(result));
  return result;
}

/**
 * Auto-ban a player after detection (called from BullMQ worker)
 */
async function autoBan(serverId, playerId, detectionId, severity, hardwareId) {
  const config = await require('./configService').getServerConfig(serverId);
  const autoBanConfig = config.autoBan || {};

  const shouldBan = (
    (severity === 'CRITICAL' && autoBanConfig.onCritical !== false) ||
    (severity === 'HIGH'     && autoBanConfig.onHigh     === true)
  );

  if (!shouldBan) return null;

  const type   = severity === 'CRITICAL' ? 'PERM_BAN' : 'TEMP_BAN';
  const reason = `[NexShield Auto-Ban] Severity: ${severity} | Detection ID: ${detectionId}`;

  const ban = await prisma.ban.create({
    data: { serverId, playerId, type, reason, bannedBy: 'NEXSHIELD_AUTO', detectionId, isGlobal: false }
  });

  if (type === 'PERM_BAN' && hardwareId) {
    await prisma.hardwareBan.create({
      data: { hardwareId, serverId, reason, isGlobal: false, createdBy: 'NEXSHIELD_AUTO' }
    });
  }

  return ban;
}

module.exports = { checkPlayerBan, autoBan };
