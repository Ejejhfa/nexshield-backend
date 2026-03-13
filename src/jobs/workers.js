import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { processDetection } from "../services/detectionService.js";
import { uploadScreenshot } from "../services/screenshotService.js";
import logger from "../utils/logger.js";

const connection = new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: null });

export function initWorkers() {
  // Detection worker
  new Worker("detections", async (job) => {
    await processDetection(job.data);
  }, { connection, concurrency: 10 });

  // Screenshot worker
  new Worker("screenshots", async (job) => {
    await uploadScreenshot(job.data);
  }, { connection, concurrency: 5 });

  logger.info("BullMQ workers initialized");
}
