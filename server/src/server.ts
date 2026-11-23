import "./config/env.js";
import { validateEnv } from "./config/env.js";
import { logger } from "./config/logger.js";

import { APP_NAME } from "./shared/index.js";

import app from "./app.js";
import { checkDatabase, closeDatabase } from "./db/client.js";
import { warmRedis } from "./config/redis.js";
import { captureException, flushErrorTracking } from "./config/error-tracking.js";
import { prewarmSpeech } from "./domains/voice/tts.js";

export default app;

async function startLocalServer() {
  validateEnv();
  if (!(await checkDatabase())) {
    throw new Error("Postgres connection check failed");
  }
  logger.info("Database connected successfully");

  // Fire-and-forget so a slow/unreachable Redis never delays startup.
  void warmRedis().then((ok) => {
    if (ok) logger.info("Redis connection warmed");
  });

  // Warm the fixed voice prompts in the background. The first spoken turn
  // then hits the in-process cache instead of waiting for Gemini TTS.
  prewarmSpeech();

  const port = Number(process.env.PORT ?? 3000);
  const server = app.listen(port, () => {
    logger.info({ port }, `${APP_NAME} API listening`);
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "Shutting down gracefully");
    server.close(async () => {
      try {
        await closeDatabase();
        logger.info("Database connection closed");
      } catch (error) {
        logger.error({ error }, "Error closing database connection");
      } finally {
        process.exit(0);
      }
    });

    setTimeout(() => {
      logger.error("Forced shutdown after timeout");
      process.exit(1);
    }, 10_000).unref();
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

if (!process.env.VERCEL) {
  process.on("unhandledRejection", (reason) => {
    logger.error({ error: reason }, "Unhandled promise rejection");
    captureException(reason);
  });

  process.on("uncaughtException", (error) => {
    logger.error({ error }, "Uncaught exception");
    captureException(error);
    void flushErrorTracking().finally(() => process.exit(1));
  });

  startLocalServer().catch((error) => {
    logger.error({ error }, "Failed to start server");
    captureException(error);
    void flushErrorTracking().finally(() => process.exit(1));
  });
}
