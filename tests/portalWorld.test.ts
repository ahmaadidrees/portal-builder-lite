import assert from "node:assert/strict";
import test from "node:test";
import {
  addReturnPortal,
  createInitialPortalWorld,
  deleteNode,
  deletePortal,
  linkExistingNode,
  markPortalReady,
  placePendingPortal,
  type PortalWorld,
} from "../src/portalWorld";

test("placing a portal makes it visible as pending without leaving the current panorama", () => {
  const world = createInitialPortalWorld({
    description: "A moonlit harbor city in ancient Alexandria",
    image: "data:image/mock",
    mode: "demo",
    prompt: "harbor pano",
    size: "2048x1024",
    subtitle: "Harbor",
    title: "Moonlit Harbor",
  });

  const updated = placePendingPortal(world, {
    label: "Lantern Alley",
    prompt: "a narrow lantern-lit alley beyond the harbor",
    sourceNodeId: world.currentNodeId,
    yaw: 42,
    pitch: -8,
  });

  assert.equal(updated.currentNodeId, world.currentNodeId);
  assert.equal(updated.portals.length, 1);
  assert.equal(updated.portals[0]?.status, "pending");
  assert.equal(updated.portals[0]?.targetNodeId, undefined);
  assert.equal(updated.nodes.length, 1);
});

test("deleting a portal removes only that connection", () => {
  const world = linkExistingNode(
    markPortalReady(
      placePendingPortal(
        createInitialPortalWorld({
          description: "A moonlit harbor city in ancient Alexandria",
          image: "data:image/mock",
          mode: "demo",
          prompt: "harbor pano",
          size: "2048x1024",
          subtitle: "Harbor",
          title: "Moonlit Harbor",
        }),
        {
          label: "Lantern Alley",
          prompt: "a narrow lantern-lit alley beyond the harbor",
          sourceNodeId: "node-root",
          yaw: 42,
          pitch: -8,
        },
      ),
      {
        portalId: "portal-1",
        scene: {
          description: "The alley continues the same moonlit harbor world.",
          image: "data:image/generated",
          mode: "demo",
          prompt: "alley pano",
          size: "2048x1024",
          subtitle: "Alley",
          title: "Lantern Alley",
        },
      },
    ),
    {
      label: "Back to Harbor",
      sourceNodeId: "node-2",
      targetNodeId: "node-root",
      yaw: 180,
      pitch: 0,
    },
  );

  const updated = deletePortal(world, "portal-1");

  assert.equal(updated.nodes.length, 2);
  assert.equal(updated.portals.length, 1);
  assert.equal(updated.portals[0]?.label, "Back to Harbor");
});

test("deleting a panorama removes connected portals and falls back when current node is deleted", () => {
  const readyWorld = markPortalReady(
    placePendingPortal(
      createInitialPortalWorld({
        description: "A moonlit harbor city in ancient Alexandria",
        image: "data:image/mock",
        mode: "demo",
        prompt: "harbor pano",
        size: "2048x1024",
        subtitle: "Harbor",
        title: "Moonlit Harbor",
      }),
      {
        label: "Lantern Alley",
        prompt: "a narrow lantern-lit alley beyond the harbor",
        sourceNodeId: "node-root",
        yaw: 42,
        pitch: -8,
      },
    ),
    {
      portalId: "portal-1",
      scene: {
        description: "The alley continues the same moonlit harbor world.",
        image: "data:image/generated",
        mode: "demo",
        prompt: "alley pano",
        size: "2048x1024",
        subtitle: "Alley",
        title: "Lantern Alley",
      },
    },
  );
  const currentWorld = { ...readyWorld, currentNodeId: "node-2" };

  const updated = deleteNode(currentWorld, "node-2");

  assert.equal(updated.nodes.length, 1);
  assert.equal(updated.currentNodeId, "node-root");
  assert.equal(updated.portals.length, 0);
});

test("marking a portal ready creates a linked panorama node", () => {
  const pendingWorld: PortalWorld = placePendingPortal(
    createInitialPortalWorld({
      description: "A moonlit harbor city in ancient Alexandria",
      image: "data:image/mock",
      mode: "demo",
      prompt: "harbor pano",
      size: "2048x1024",
      subtitle: "Harbor",
      title: "Moonlit Harbor",
    }),
    {
      label: "Lantern Alley",
      prompt: "a narrow lantern-lit alley beyond the harbor",
      sourceNodeId: "node-root",
      yaw: 42,
      pitch: -8,
    },
  );

  const readyWorld = markPortalReady(pendingWorld, {
    portalId: pendingWorld.portals[0]?.id ?? "",
    scene: {
      description: "The alley continues the same moonlit harbor world.",
      image: "data:image/generated",
      mode: "demo",
      prompt: "alley pano",
      size: "2048x1024",
      subtitle: "Alley",
      title: "Lantern Alley",
    },
  });

  assert.equal(readyWorld.nodes.length, 2);
  assert.equal(readyWorld.portals[0]?.status, "ready");
  assert.equal(readyWorld.portals[0]?.targetNodeId, "node-2");
  assert.equal(readyWorld.nodes[1]?.image, "data:image/generated");
});

test("marking a generated portal ready does not guess a return portal location", () => {
  const pendingWorld = placePendingPortal(
    createInitialPortalWorld({
      description: "A moonlit harbor city in ancient Alexandria",
      image: "data:image/mock",
      mode: "demo",
      prompt: "harbor pano",
      size: "2048x1024",
      subtitle: "Harbor",
      title: "Moonlit Harbor",
    }),
    {
      label: "Lantern Alley",
      prompt: "a narrow lantern-lit alley beyond the harbor",
      sourceNodeId: "node-root",
      yaw: 42,
      pitch: -8,
    },
  );

  const readyWorld = markPortalReady(pendingWorld, {
    portalId: pendingWorld.portals[0]?.id ?? "",
    scene: {
      description: "The alley continues the same moonlit harbor world.",
      image: "data:image/generated",
      mode: "demo",
      prompt: "alley pano",
      size: "2048x1024",
      subtitle: "Alley",
      title: "Lantern Alley",
    },
  });

  assert.equal(readyWorld.portals.length, 1);
  assert.equal(readyWorld.portals[0]?.sourceNodeId, "node-root");
  assert.equal(readyWorld.portals[0]?.targetNodeId, "node-2");
});

test("adding a return portal creates a ready backdoor from the child to the parent", () => {
  const pendingWorld = placePendingPortal(
    createInitialPortalWorld({
      description: "A moonlit harbor city in ancient Alexandria",
      image: "data:image/mock",
      mode: "demo",
      prompt: "harbor pano",
      size: "2048x1024",
      subtitle: "Harbor",
      title: "Moonlit Harbor",
    }),
    {
      label: "Lantern Alley",
      prompt: "a narrow lantern-lit alley beyond the harbor",
      sourceNodeId: "node-root",
      yaw: 42,
      pitch: -8,
    },
  );
  const readyWorld = markPortalReady(pendingWorld, {
    portalId: pendingWorld.portals[0]?.id ?? "",
    scene: {
      description: "The alley continues the same moonlit harbor world.",
      image: "data:image/generated",
      mode: "demo",
      prompt: "alley pano",
      size: "2048x1024",
      subtitle: "Alley",
      title: "Lantern Alley",
    },
  });

  const withReturn = addReturnPortal(readyWorld, {
    childNodeId: "node-2",
    parentNodeId: "node-root",
  });

  assert.equal(withReturn.portals.length, 2);
  assert.equal(withReturn.portals[1]?.kind, "return");
  assert.equal(withReturn.portals[1]?.status, "ready");
  assert.equal(withReturn.portals[1]?.sourceNodeId, "node-2");
  assert.equal(withReturn.portals[1]?.targetNodeId, "node-root");
  assert.match(withReturn.portals[1]?.label ?? "", /Back to Moonlit Harbor/);
});

test("adding a return portal is idempotent for the same child and parent", () => {
  const world = createInitialPortalWorld({
    description: "A moonlit harbor city in ancient Alexandria",
    image: "data:image/mock",
    mode: "demo",
    prompt: "harbor pano",
    size: "2048x1024",
    subtitle: "Harbor",
    title: "Moonlit Harbor",
  });

  const once = addReturnPortal(
    {
      ...world,
      nodes: [
        ...world.nodes,
        {
          description: "A lantern alley.",
          id: "node-2",
          image: "data:image/generated",
          mode: "demo",
          prompt: "alley pano",
          size: "2048x1024",
          subtitle: "Alley",
          title: "Lantern Alley",
        },
      ],
    },
    {
      childNodeId: "node-2",
      parentNodeId: "node-root",
    },
  );
  const twice = addReturnPortal(once, {
    childNodeId: "node-2",
    parentNodeId: "node-root",
  });

  assert.equal(twice.portals.length, 1);
});

test("linking an existing node creates a ready portal without adding a panorama", () => {
  const pendingWorld = placePendingPortal(
    createInitialPortalWorld({
      description: "A moonlit harbor city in ancient Alexandria",
      image: "data:image/mock",
      mode: "demo",
      prompt: "harbor pano",
      size: "2048x1024",
      subtitle: "Harbor",
      title: "Moonlit Harbor",
    }),
    {
      label: "Lantern Alley",
      prompt: "a narrow lantern-lit alley beyond the harbor",
      sourceNodeId: "node-root",
      yaw: 42,
      pitch: -8,
    },
  );
  const readyWorld = markPortalReady(pendingWorld, {
    portalId: pendingWorld.portals[0]?.id ?? "",
    scene: {
      description: "The alley continues the same moonlit harbor world.",
      image: "data:image/generated",
      mode: "demo",
      prompt: "alley pano",
      size: "2048x1024",
      subtitle: "Alley",
      title: "Lantern Alley",
    },
  });

  const linkedWorld = linkExistingNode(readyWorld, {
    label: "Shortcut to Harbor",
    sourceNodeId: "node-2",
    targetNodeId: "node-root",
    yaw: 12,
    pitch: 4,
  });

  assert.equal(linkedWorld.nodes.length, 2);
  assert.equal(linkedWorld.portals.at(-1)?.kind, "link");
  assert.equal(linkedWorld.portals.at(-1)?.status, "ready");
  assert.equal(linkedWorld.portals.at(-1)?.targetNodeId, "node-root");
});
