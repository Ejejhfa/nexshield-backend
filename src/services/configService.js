// services/configService.js
'use strict';

const { prisma } = require('../utils/db');

const TIER_DEFAULTS = {
  FREE:       { modules: [], autoBan: { onCritical: false, onHigh: false }, maxPlayers: 0 },
  BASIC:      { modules: ['noclip','godmode','weapon','vehicle','speed','event'], autoBan: { onCritical: true, onHigh: false }, maxPlayers: 100 },
  PRO:        { modules: ['noclip','godmode','weapon','vehicle','speed','event','injection','resource','trigger','screenshot'], autoBan: { onCritical: true, onHigh: true }, maxPlayers: 500 },
  ENTERPRISE: { modules: ['*'], autoBan: { onCritical: true, onHigh: true }, maxPlayers: 9999 },
};

async function buildServerConfig(server, tier = 'FREE') {
  const tierDefaults = TIER_DEFAULTS[tier] || TIER_DEFAULTS.FREE;
  const serverConfig  = server.config || {};
  return {
    modules:        serverConfig.modules        ?? tierDefaults.modules,
    autoBan:        serverConfig.autoBan        ?? tierDefaults.autoBan,
    maxPlayers:     tierDefaults.maxPlayers,
    thresholds: {
      noclipVerticalSpeed:    serverConfig.noclipVerticalSpeed    ?? 50,
      godmodeRegenRate:       serverConfig.godmodeRegenRate       ?? 5,
      speedMaxVelocity:       serverConfig.speedMaxVelocity       ?? 150,
      superJumpMinZ:          serverConfig.superJumpMinZ          ?? 15,
      eventFloodRatePerSec:   serverConfig.eventFloodRatePerSec   ?? 50,
      weaponGrantsPerMin:     serverConfig.weaponGrantsPerMin     ?? 3,
      vehicleSpawnsPerMin:    serverConfig.vehicleSpawnsPerMin    ?? 2,
    },
    screenshotOnDetection:    tier !== 'FREE' && tier !== 'BASIC',
    globalBanDbAccess:        tier !== 'FREE',
    logRetentionDays:         tier === 'ENTERPRISE' ? 90 : tier === 'PRO' ? 30 : 7,
  };
}

async function getServerConfig(serverId) {
  const server = await prisma.server.findUnique({ where: { id: serverId }, include: { owner: { include: { subscription: true } } } });
  if (!server) return TIER_DEFAULTS.FREE;
  return buildServerConfig(server, server.owner.subscription?.tier);
}

module.exports = { buildServerConfig, getServerConfig };
