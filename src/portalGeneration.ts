import type { PanoramaScene } from "./portalWorld";

export const defaultPortalMode = "generate";

interface PortalPromptInput {
  scene: PanoramaScene;
  destination: string;
  portalPosition: { yaw: number; pitch: number };
}

interface PortalRequestInput {
  scene: PanoramaScene;
  destination: string;
  portalPosition: { yaw: number; pitch: number };
}

export function buildPortalLabel(destination: string) {
  const clause = destination.split(/[,.]/)[0]?.trim() ?? "";
  const phrase = clause.split(/\s+(?:through|beyond|behind|inside|outside|under|over|across|past|with|from|to|into|near|above|below|in)\s+/i)[0]?.trim() || clause;
  const label = phrase.replace(/^(?:a|an|the)\s+/i, "").trim() || phrase;
  const trimmedLabel = truncateAtWord(label, 31);

  return trimmedLabel ? capitalizeFirst(trimmedLabel) : "New Portal";
}

export function buildPortalPrompt({
  destination,
  portalPosition,
  scene,
}: PortalPromptInput) {
  const destinationBrief = destination.trim() || "Continue naturally from the clicked view.";

  return `
Create the next connected destination in this explorable classroom-safe 360 world.

Current place:
- Title: ${scene.title}
- Description: ${scene.description}

Portal placement:
- yaw ${roundDegrees(portalPosition.yaw)} degrees
- pitch ${roundDegrees(portalPosition.pitch)} degrees

Destination:
${destinationBrief}

Requirements:
- true 2:1 equirectangular 360 panorama
- first-person eye-level viewpoint from a natural pause point beyond the portal
- match the current world's style, lighting logic, and classroom-safe tone
- seamless left/right edge continuity, continuous horizon
- no text, labels, UI, border, logos, watermark, split panels, collage, or fisheye
  `.trim();
}

function roundDegrees(value: number) {
  return value < 0 ? -Math.round(Math.abs(value)) : Math.round(value);
}

function truncateAtWord(value: string, maxLength: number) {
  if (value.length <= maxLength) {
    return value;
  }

  const candidate = value.slice(0, maxLength + 1);
  const lastSpace = candidate.lastIndexOf(" ");

  return (lastSpace >= 12 ? candidate.slice(0, lastSpace) : value.slice(0, maxLength)).trim();
}

function capitalizeFirst(value: string) {
  return value ? `${value[0].toLocaleUpperCase()}${value.slice(1)}` : value;
}

export function buildPortalRequest({
  destination,
  portalPosition,
  scene,
}: PortalRequestInput) {
  return {
    prompt: buildPortalPrompt({
      destination,
      portalPosition,
      scene,
    }),
  };
}
