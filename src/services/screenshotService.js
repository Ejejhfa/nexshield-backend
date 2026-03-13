import { S3Client, PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { prisma } from "../models/prisma.js";
import { v4 as uuidv4 } from "uuid";
import logger from "../utils/logger.js";

const s3 = new S3Client({
  endpoint: process.env.S3_ENDPOINT,
  region: "auto",
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY_ID,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY,
  },
});

export async function uploadScreenshot({ detectionId, serverId, filename, mimetype, buffer }) {
  try {
    const key = `screenshots/${serverId}/${detectionId}/${uuidv4()}.jpg`;

    await s3.send(new PutObjectCommand({
      Bucket: process.env.S3_BUCKET_NAME,
      Key: key,
      Body: Buffer.from(buffer),
      ContentType: mimetype || "image/jpeg",
    }));

    const url = `${process.env.S3_PUBLIC_URL}/${key}`;

    await prisma.screenshot.create({
      data: {
        detectionId,
        s3Key: key,
        url,
        sizeBytes: buffer.length,
      },
    });

    logger.info({ detectionId, key }, "Screenshot uploaded");
    return url;
  } catch (err) {
    logger.error({ err, detectionId }, "Screenshot upload failed");
  }
}
