'use strict';
const Redis = require('ioredis');
const redisClient = new Redis(process.env.REDIS_URL || 'redis://localhost:6379', {
  maxRetriesPerRequest: 3,
  lazyConnect: true,
  enableReadyCheck: false,
});
redisClient.on('error', (err) => console.error('Redis error:', err.message));
module.exports = { redisClient };
