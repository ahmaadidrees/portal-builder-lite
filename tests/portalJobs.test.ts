import assert from "node:assert/strict";
import test from "node:test";
import { worldPacketToScene, type WorldPacket } from "../src/portalJobs";

test("worldPacketToScene converts a ready WorldPacket into a panorama scene", () => {
  const packet: WorldPacket = {
    id: "world-1",
    prompt: "a cedar observatory above the clouds",
    panoramaUrl: "data:image/svg+xml,world",
    status: "ready",
    metrics: {
      generationSeconds: 2.8,
      workerId: "mock-local",
    },
  };

  const scene = worldPacketToScene(packet);

  assert.equal(scene.mode, "runpod");
  assert.equal(scene.image, "data:image/svg+xml,world");
  assert.equal(scene.prompt, packet.prompt);
  assert.equal(scene.size, "2048x1024");
  assert.match(scene.title, /Cedar Observatory/i);
  assert.match(scene.description, /cedar observatory above the clouds/i);
});

test("worldPacketToScene can preserve user-facing portal destination metadata", () => {
  const packet: WorldPacket = {
    id: "world-portal-1",
    prompt: "Create the next connected destination in this explorable classroom-safe 360 world.",
    panoramaUrl: "data:image/svg+xml,world",
    status: "ready",
  };

  const scene = worldPacketToScene(packet, {
    description: "inside the Krusty Krab kitchen",
    prompt: "inside the Krusty Krab kitchen",
    title: "Krusty Krab kitchen",
  });

  assert.equal(scene.title, "Krusty Krab kitchen");
  assert.equal(scene.description, "inside the Krusty Krab kitchen");
  assert.equal(scene.prompt, "inside the Krusty Krab kitchen");
});
