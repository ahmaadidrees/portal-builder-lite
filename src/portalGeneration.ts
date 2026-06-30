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
  const destinationBrief = compactText(destination.trim() || "Continue naturally from the clicked view.", 140);
  const currentPlace = compactSceneContext(scene);

  return [
    `Destination: ${destinationBrief}`,
    "True 2:1 equirectangular 360 panorama, eye-level just beyond this portal.",
    `Current: ${currentPlace}`,
    `Direction: yaw ${roundDegrees(portalPosition.yaw)} degrees, pitch ${roundDegrees(portalPosition.pitch)} degrees.`,
    "Match current lighting, tone, and world logic; seamless horizon.",
    "No text, labels, UI, borders, logos, watermark, collage, fisheye, people, faces.",
  ].join("\n");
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

function compactSceneContext(scene: PanoramaScene) {
  const title = isGenericGeneratedTitle(scene.title) ? "current generated place" : scene.title;
  const description = cleanGeneratedDescription(scene.description);

  return description ? `${compactText(title, 56)} - ${compactText(description, 92)}` : compactText(title, 96);
}

function cleanGeneratedDescription(description: string) {
  const cleaned = description
    .replace(/^Generated world for\s+/i, "")
    .replace(/\s+/g, " ")
    .trim();

  if (/Create the next connected destination|^Destination:|True 2:1 equirectangular 360 panorama/i.test(cleaned)) {
    return "";
  }

  return cleaned.replace(/[.。]+$/, "");
}

function isGenericGeneratedTitle(title: string) {
  return /^Create The Next Connected$/i.test(title.trim());
}

function compactText(value: string, maxLength: number) {
  const cleaned = value.replace(/\s+/g, " ").trim();

  return truncateAtWord(cleaned, maxLength);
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
