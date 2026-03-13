import { Queue } from "bullmq";
import { Redis } from "ioredis";

const connection = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: null });

export const detectionQueue = new Queue("detections", { connection });
export const screenshotQueue = new Queue("screenshots", { connection });
export const webhookQueue = new Queue("webhooks", { connection });
export const analyticsQueue = new Queue("analytics", { connection });
