import { Redis } from "ioredis";
import logger from "../utils/logger.js";

// Map of ownerId -> Set of WebSocket connections
const connections = new Map();

// Redis pub/sub for multi-pod scaling
const publisher = new Redis(process.env.REDIS_URL);
const subscriber = new Redis(process.env.REDIS_URL);

subscriber.subscribe("nexshield:events", (err) => {
  if (err) logger.error({ err }, "Redis subscribe error");
});

subscriber.on("message", (channel, message) => {
  try {
    const { ownerId, event, data } = JSON.parse(message);
    sendToOwner(ownerId, event, data);
  } catch {}
});

function sendToOwner(ownerId, event, data) {
  const sockets = connections.get(ownerId);
  if (!sockets) return;
  const payload = JSON.stringify({ event, data, ts: Date.now() });
  for (const socket of sockets) {
    if (socket.readyState === 1) socket.send(payload);
  }
}

export function broadcast(ownerId, event, data) {
  // Broadcast via Redis for multi-pod support
  publisher.publish("nexshield:events", JSON.stringify({ ownerId, event, data }));
}

export function broadcastToOwner(ownerId, event, data) {
  sendToOwner(ownerId, event, data);
}

export default async function wsHandler(socket, req) {
  let ownerId = null;

  socket.on("message", async (raw) => {
    try {
      const msg = JSON.parse(raw.toString());

      if (msg.type === "auth") {
        // Verify JWT token sent on connection
        const decoded = req.server.jwt.verify(msg.token);
        ownerId = decoded.sub;
        if (!connections.has(ownerId)) connections.set(ownerId, new Set());
        connections.get(ownerId).add(socket);
        socket.send(JSON.stringify({ event: "auth:success", data: { ownerId } }));
        logger.info({ ownerId }, "WS client authenticated");
      }
    } catch (err) {
      socket.send(JSON.stringify({ event: "error", data: { message: "Auth failed" } }));
    }
  });

  socket.on("close", () => {
    if (ownerId) {
      connections.get(ownerId)?.delete(socket);
      if (connections.get(ownerId)?.size === 0) connections.delete(ownerId);
    }
  });
}
