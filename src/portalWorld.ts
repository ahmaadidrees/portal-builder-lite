export interface PanoramaScene {
  mode: "mock" | "runpod";
  title: string;
  subtitle: string;
  description: string;
  prompt: string;
  image: string;
  size: string;
}

export interface PortalNode extends PanoramaScene {
  id: string;
}

export type PortalStatus = "pending" | "ready" | "failed";
export type PortalKind = "generated" | "link" | "return";

export interface Portal {
  id: string;
  sourceNodeId: string;
  targetNodeId?: string;
  label: string;
  prompt?: string;
  yaw: number;
  pitch: number;
  radiusDeg: number;
  status: PortalStatus;
  kind: PortalKind;
}

export interface PortalWorld {
  currentNodeId: string;
  nodes: PortalNode[];
  portals: Portal[];
  nextNodeIndex?: number;
  nextPortalIndex?: number;
}

interface PendingPortalInput {
  sourceNodeId: string;
  label: string;
  prompt: string;
  yaw: number;
  pitch: number;
}

export function createInitialPortalWorld(scene: PanoramaScene): PortalWorld {
  return {
    currentNodeId: "node-root",
    nodes: [{ ...scene, id: "node-root" }],
    portals: [],
    nextNodeIndex: 2,
    nextPortalIndex: 1,
  };
}

export function getCurrentNode(world: PortalWorld) {
  return world.nodes.find((node) => node.id === world.currentNodeId) ?? world.nodes[0];
}

export function getPortalsForNode(world: PortalWorld, nodeId = world.currentNodeId) {
  return world.portals.filter((portal) => portal.sourceNodeId === nodeId);
}

export function placePendingPortal(world: PortalWorld, input: PendingPortalInput): PortalWorld {
  const { id, nextPortalIndex } = allocatePortalId(world);
  const portal: Portal = {
    id,
    sourceNodeId: input.sourceNodeId,
    label: input.label.trim() || `Portal ${nextPortalIndex - 1}`,
    prompt: input.prompt.trim(),
    yaw: normalizeDegrees(input.yaw),
    pitch: clamp(input.pitch, -72, 72),
    radiusDeg: 13,
    status: "pending",
    kind: "generated",
  };

  return {
    ...world,
    nextPortalIndex,
    portals: [...world.portals, portal],
  };
}

export function markPortalReady(
  world: PortalWorld,
  input: {
    portalId: string;
    scene: PanoramaScene;
  },
): PortalWorld {
  const portal = world.portals.find((candidate) => candidate.id === input.portalId);

  if (!portal || portal.status !== "pending") {
    return world;
  }

  const { id: nextNodeId, nextNodeIndex } = allocateNodeId(world);
  const nextNode: PortalNode = { ...input.scene, id: nextNodeId };

  return {
    ...world,
    nextNodeIndex,
    nodes: [...world.nodes, nextNode],
    portals: world.portals.map((portal) =>
      portal.id === input.portalId ? { ...portal, status: "ready" as const, targetNodeId: nextNodeId } : portal,
    ),
  };
}

export function completeGeneratedPortal(
  world: PortalWorld,
  input: {
    portalId: string;
    scene: PanoramaScene;
  },
): PortalWorld {
  return markPortalReady(world, input);
}

export function linkExistingNode(
  world: PortalWorld,
  input: {
    sourceNodeId: string;
    targetNodeId: string;
    label: string;
    yaw: number;
    pitch: number;
  },
): PortalWorld {
  if (!world.nodes.some((node) => node.id === input.sourceNodeId) || !world.nodes.some((node) => node.id === input.targetNodeId)) {
    return world;
  }

  const { id, nextPortalIndex } = allocatePortalId(world);

  return {
    ...world,
    nextPortalIndex,
    portals: [
      ...world.portals,
      buildReadyPortal({
        id,
        kind: "link",
        label: input.label,
        pitch: input.pitch,
        sourceNodeId: input.sourceNodeId,
        targetNodeId: input.targetNodeId,
        yaw: input.yaw,
      }),
    ],
  };
}

export function addReturnPortal(
  world: PortalWorld,
  input: {
    childNodeId: string;
    parentNodeId: string;
  },
): PortalWorld {
  const childNode = world.nodes.find((node) => node.id === input.childNodeId);
  const parentNode = world.nodes.find((node) => node.id === input.parentNodeId);

  if (!childNode || !parentNode) {
    return world;
  }

  const existingReturn = world.portals.some(
    (portal) =>
      portal.status === "ready" &&
      portal.kind === "return" &&
      portal.sourceNodeId === input.childNodeId &&
      portal.targetNodeId === input.parentNodeId,
  );

  if (existingReturn) {
    return world;
  }

  const { id, nextPortalIndex } = allocatePortalId(world);

  return {
    ...world,
    nextPortalIndex,
    portals: [
      ...world.portals,
      buildReadyPortal({
        id,
        kind: "return",
        label: `Back to ${parentNode.title}`,
        pitch: 0,
        sourceNodeId: childNode.id,
        targetNodeId: parentNode.id,
        yaw: 180,
      }),
    ],
  };
}

export function markPortalFailed(world: PortalWorld, portalId: string): PortalWorld {
  return {
    ...world,
    portals: world.portals.map((portal) => (portal.id === portalId ? { ...portal, status: "failed" } : portal)),
  };
}

export function deletePortal(world: PortalWorld, portalId: string): PortalWorld {
  return {
    ...world,
    portals: world.portals.filter((portal) => portal.id !== portalId),
  };
}

export function deleteNode(world: PortalWorld, nodeId: string): PortalWorld {
  if (world.nodes.length <= 1 || !world.nodes.some((node) => node.id === nodeId)) {
    return world;
  }

  const nodes = world.nodes.filter((node) => node.id !== nodeId);
  const currentNodeId = world.currentNodeId === nodeId ? nodes[0]?.id ?? world.currentNodeId : world.currentNodeId;

  return {
    ...world,
    currentNodeId,
    nodes,
    portals: world.portals.filter((portal) => portal.sourceNodeId !== nodeId && portal.targetNodeId !== nodeId),
  };
}

export function moveToNode(world: PortalWorld, nodeId: string): PortalWorld {
  if (!world.nodes.some((node) => node.id === nodeId)) {
    return world;
  }

  return {
    ...world,
    currentNodeId: nodeId,
  };
}

function normalizeDegrees(value: number) {
  return ((((value + 180) % 360) + 360) % 360) - 180;
}

function clamp(value: number, min: number, max: number) {
  return Math.min(Math.max(value, min), max);
}

function allocatePortalId(world: PortalWorld) {
  const index = world.nextPortalIndex ?? inferNextIndex(world.portals.map((portal) => portal.id), "portal");

  return {
    id: `portal-${index}`,
    nextPortalIndex: index + 1,
  };
}

function allocateNodeId(world: PortalWorld) {
  const index = world.nextNodeIndex ?? inferNextIndex(world.nodes.map((node) => node.id), "node");

  return {
    id: `node-${index}`,
    nextNodeIndex: index + 1,
  };
}

function inferNextIndex(ids: string[], prefix: string) {
  const maxIndex = ids.reduce((max, id) => {
    const match = new RegExp(`^${prefix}-(\\d+)$`).exec(id);
    const parsed = match ? Number.parseInt(match[1] ?? "", 10) : Number.NaN;

    return Number.isFinite(parsed) ? Math.max(max, parsed) : max;
  }, 0);

  return maxIndex + 1;
}

function buildReadyPortal(input: {
  id: string;
  sourceNodeId: string;
  targetNodeId: string;
  label: string;
  yaw: number;
  pitch: number;
  kind: PortalKind;
}): Portal {
  return {
    id: input.id,
    sourceNodeId: input.sourceNodeId,
    targetNodeId: input.targetNodeId,
    label: input.label.trim() || "Portal",
    yaw: normalizeDegrees(input.yaw),
    pitch: clamp(input.pitch, -72, 72),
    radiusDeg: 13,
    status: "ready",
    kind: input.kind,
  };
}
