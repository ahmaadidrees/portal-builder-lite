import "dotenv/config";
import cors from "cors";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildPanoramaScene, isAccessAllowed } from "./panorama-core.mjs";
import { createPortalBuilderAdapterFromEnv, registerPortalBuilderRoutes } from "./portal-builder-adapter.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, "..");
const distDir = path.join(rootDir, "dist");
const app = express();
const port = Number(process.env.PORT || 8787);
const portalBuilderAdapter = createPortalBuilderAdapterFromEnv(process.env);

app.use(cors({ origin: true }));
app.use(express.json({ limit: "20mb" }));

app.get("/api/health", (_request, response) => {
  response.json({ ok: true });
});

app.post("/api/panorama", async (request, response) => {
  const prompt = typeof request.body?.prompt === "string" ? request.body.prompt.trim() : "";
  const quality = request.body?.quality === "medium" ? "medium" : "low";
  const accessCode = typeof request.body?.accessCode === "string" ? request.body.accessCode : "";
  const referenceImage = typeof request.body?.referenceImage === "string" ? request.body.referenceImage : "";

  if (!isAccessAllowed(accessCode, rootDir)) {
    response.status(401).json({ error: "Enter the class access code to generate images." });
    return;
  }

  if (!prompt) {
    response.status(400).json({ error: "A world prompt is required." });
    return;
  }

  try {
    response.json(await buildPanoramaScene({ prompt, quality, rootDir, referenceImage }));
  } catch (error) {
    response.status(500).json({
      error: error instanceof Error ? error.message : "Panorama generation failed.",
    });
  }
});

registerPortalBuilderRoutes(app, portalBuilderAdapter);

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
