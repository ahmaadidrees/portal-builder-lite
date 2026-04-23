import { buildPanoramaScene } from "../server/panorama-core.mjs";

export default async function handler(request, response) {
  if (request.method !== "POST") {
    response.setHeader("Allow", "POST");
    response.status(405).json({ error: "Method not allowed." });
    return;
  }

  const prompt = typeof request.body?.prompt === "string" ? request.body.prompt.trim() : "";
  const quality = request.body?.quality === "medium" ? "medium" : "low";

  if (!prompt) {
    response.status(400).json({ error: "A world prompt is required." });
    return;
  }

  try {
    response.status(200).json(await buildPanoramaScene({ prompt, quality }));
  } catch (error) {
    response.status(500).json({
      error: error instanceof Error ? error.message : "Panorama generation failed.",
    });
  }
}
