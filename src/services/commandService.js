'use strict';

const { redisClient } = require('../utils/redis');

/**
 * Queue a command for a FiveM server to pick up on next heartbeat
 */
async function queueCommand(serverId, command) {
  const key = `commands:${serverId}`;
  await redisClient.rpush(key, JSON.stringify({ ...command, id: require('crypto').randomUUID(), createdAt: new Date().toISOString() }));
  await redisClient.expire(key, 300); // Commands expire after 5 minutes if not fetched
}

/**
 * Get and clear all pending commands for a server
 */
async function getPendingCommands(serverId) {
  const key = `commands:${serverId}`;
  const commands = await redisClient.lrange(key, 0, -1);
  if (commands.length > 0) await redisClient.del(key);
  return commands.map(c => { try { return JSON.parse(c); } catch { return null; } }).filter(Boolean);
}

module.exports = { queueCommand, getPendingCommands };
