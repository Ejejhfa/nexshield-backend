'use strict';

const { Worker } = require('bullmq');
const { prisma } = require('../utils/db');
const { logger } = require('../utils/logger');
const banService     = require('../services/banService');
const webhookService = require('../services/webhookService');
const commandService = require('../services/commandService');
const { emitToOwner } = require('../websocket/hub');

const connection = {
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379')
};

function startWorkers() {
  // ── Detection processor ──────────────────────────────────────────────────
  const detectionWorker = new Worker('nexshield:detections', async (job) => {
    const { detectionId, serverId, playerId, severity, hardwareId } = job.data;

    const detection = await prisma.detection.findUnique({
      where: { id: detectionId },
      include: { player: true, server: { include: { owner: true } } }
    });
    if (!detection) return;

    // Auto-ban based on severity
    const ban = await banService.autoBan(serverId, playerId, detectionId, severity, hardwareId);

    // If banned, queue kick command to FiveM
    if (ban) {
      await commandService.queueCommand(serverId, {
        type:     'BAN_PLAYER',
        playerId: detection.player.license,
        reason:   ban.reason,
        banId:    ban.id,
      });
      emitToOwner(detection.server.ownerId, 'ban:auto', {
        playerName: detection.player.name,
        reason:     ban.reason,
        severity,
      });
    }

    // Trigger screenshot for HIGH/CRITICAL
    if (['HIGH', 'CRITICAL'].includes(severity)) {
      await commandService.queueCommand(serverId, {
        type:        'TAKE_SCREENSHOT',
        playerId:    detection.player.license,
        detectionId,
      });
    }

    // Dispatch webhook
    await webhookService.dispatch(serverId, 'detection', {
      type:        detection.type,
      severity,
      description: detection.description,
      player:      { name: detection.player.name, steamId: detection.player.steamId },
      serverName:  detection.server.name,
    });

    logger.info({ detectionId, severity, playerId }, 'Detection processed');
  }, { connection, concurrency: 10 });

  // ── Screenshot uploader ──────────────────────────────────────────────────
  const screenshotWorker = new Worker('nexshield:screenshots', async (job) => {
    const { detectionId, serverId, fileName, mimeType, buffer } = job.data;

    try {
      const { S3Client, PutObjectCommand } = require('@aws-sdk/client-s3');
      const s3 = new S3Client({
        region:   process.env.AWS_REGION || 'auto',
        endpoint: process.env.S3_ENDPOINT,
        credentials: {
          accessKeyId:     process.env.AWS_ACCESS_KEY_ID,
          secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
        }
      });

      const key = `screenshots/${serverId}/${detectionId}/${Date.now()}-${fileName}`;
      const buf = Buffer.from(buffer, 'base64');

      await s3.send(new PutObjectCommand({
        Bucket:      process.env.S3_BUCKET,
        Key:         key,
        Body:        buf,
        ContentType: mimeType,
        ACL:         'private',
      }));

      const url = `${process.env.S3_PUBLIC_URL}/${key}`;
      await prisma.screenshot.create({ data: { detectionId, s3Key: key, url, sizeBytes: buf.length } });
      await prisma.detection.update({ where: { id: detectionId }, data: { evidenceUrl: url } });

      logger.info({ detectionId, key }, 'Screenshot uploaded');
    } catch (err) {
      logger.error({ err, detectionId }, 'Screenshot upload failed');
      throw err;
    }
  }, { connection, concurrency: 5 });

  detectionWorker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, 'Detection job failed');
  });

  screenshotWorker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err }, 'Screenshot job failed');
  });

  logger.info('🔧 NexShield workers started');
  return { detectionWorker, screenshotWorker };
}

module.exports = { startWorkers };
