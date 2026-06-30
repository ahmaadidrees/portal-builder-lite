import type { PanoramaScene } from "./portalWorld";

export type WorldPacketStatus = "queued" | "warming" | "generating" | "ready" | "failed";

export interface WorldPacket {
  id: string;
  prompt: string;
  panoramaUrl: string;
  status: WorldPacketStatus;
  metrics?: {
    queuedAt?: string;
    startedAt?: string;
    completedAt?: string;
    coldStartSeconds?: number;
    modelLoadSeconds?: number;
    generationSeconds?: number;
    workerId?: string;
  };
  depthUrl?: string;
  splatUrl?: string;
  title?: string;
  subtitle?: string;
  description?: string;
}

export interface PortalBuilderJob {
  id: string;
  status: WorldPacketStatus;
  input?: {
    prompt?: string;
    parentWorldId?: string;
    portalId?: string;
    metadata?: Record<string, unknown>;
  };
  world?: WorldPacket;
  metrics?: WorldPacket["metrics"];
  error?: string;
}

export function worldPacketToScene(packet: WorldPacket): PanoramaScene {
  return {
    description: packet.description ?? `Generated world for ${packet.prompt || packet.id}.`,
    image: packet.panoramaUrl,
    mode: "demo",
    prompt: packet.prompt,
    size: "2048x1024",
    subtitle: packet.subtitle ?? statusLabel(packet.status),
    title: packet.title ?? titleFromPrompt(packet.prompt),
  };
}

export function statusLabel(status: WorldPacketStatus) {
  return status === "queued"
    ? "Queued"
    : status === "warming"
      ? "Warming"
      : status === "generating"
        ? "Generating"
        : status === "failed"
          ? "Failed"
          : "Ready";
}

function titleFromPrompt(prompt: string) {
  const cleaned = prompt
    .trim()
    .replace(/[^\w\s-]/g, "")
    .replace(/\s+/g, " ");
  const words = (cleaned || "Untitled world").split(" ").slice(0, 4);

  return words.map((word) => `${word.charAt(0).toLocaleUpperCase()}${word.slice(1)}`).join(" ");
}
