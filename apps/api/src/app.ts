import express from "express";
import cors from "cors";
import helmet from "helmet";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { env } from "./config/env.js";
import { correlationId } from "./middleware/correlation-id.js";
import { requireSameOrigin } from "./middleware/same-origin.js";
import { errorHandler } from "./middleware/error-handler.js";
import { prisma } from "./lib/prisma.js";
import { lmsWebhookRouter } from "./modules/lms-integration/webhook.js";
import { omnichannelWebhookRouter } from "./modules/omnichannel/webhooks.js";
import { brandImagesRouter } from "./modules/settings/brand-images.js";
import { documentsHttpRouter } from "./modules/documents/upload.js";
import { appRouter } from "./trpc/router.js";
import { createContext } from "./trpc/context.js";

export const app = express();

app.disable("x-powered-by");
app.use(helmet());
app.use(cors({ origin: [env.APP_URL], credentials: true }));
// Signed server-to-server webhook: needs the raw body, so it's mounted before express.json and outside /api.
app.use("/integrations/lms/webhook", lmsWebhookRouter);
app.use("/integrations/omnichannel", omnichannelWebhookRouter);
// Brand image uploads carry base64 file contents (hero up to 2 MB), so only that call gets a larger body limit.
app.use("/api/trpc/settings.uploadBrandImage", express.json({ limit: "4mb" }));
app.use(express.json({ limit: "1mb" }));
app.use(correlationId);
app.use("/api", requireSameOrigin);

// Plain HTTP for infrastructure probes; LMS webhooks will also live outside tRPC.
app.get("/health", async (_req, res) => {
  await prisma.$queryRaw`SELECT 1`;
  res.json({ status: "ok" });
});

app.use("/api/branding", brandImagesRouter);
// Document upload (multipart) and development-storage downloads; see docs/api-contracts.md §4.1 and §4.3.
app.use("/api/documents", documentsHttpRouter);

app.use(
  "/api/trpc",
  createExpressMiddleware({
    router: appRouter,
    createContext,
    onError({ error, path, ctx }) {
      if (error.code === "INTERNAL_SERVER_ERROR") {
        console.error({ correlationId: ctx?.correlationId, path, err: error.cause ?? error });
      }
    },
  }),
);

app.use(errorHandler);
