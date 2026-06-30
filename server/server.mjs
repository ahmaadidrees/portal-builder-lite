import "dotenv/config";
import cors from "cors";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPortalBuilderAdapterFromEnv, registerPortalBuilderRoutes } from "./portal-builder-adapter.mjs";
import { createPortalRuntimeController, registerPortalRuntimeRoutes } from "./portal-runtime-control.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");
const app = express();
const port = Number(process.env.PORT || 8787);
const portalBuilderAdapter = createPortalBuilderAdapterFromEnv(process.env);
const portalRuntimeController = createPortalRuntimeController({
  env: process.env,
  adapter: portalBuilderAdapter,
});

app.use(cors({ origin: true }));
app.use(express.json({ limit: "20mb" }));

app.get("/api/health", (_request, response) => {
  response.json({ ok: true });
});

registerPortalBuilderRoutes(app, portalBuilderAdapter);
registerPortalRuntimeRoutes(app, portalRuntimeController);

app.use("/api", (error, _request, response, _next) => {
  response.status(500).json({
    error: error instanceof Error ? error.message : "Portal Builder API request failed.",
  });
});

if (process.env.NODE_ENV === "production") {
  app.use(express.static(distDir));
  app.get(/.*/, (_request, response) => {
    response.sendFile(path.join(distDir, "index.html"));
  });
}

app.listen(port, () => {
  console.log(`Image Explorer server listening on http://localhost:${port}`);
});
