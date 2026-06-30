import assert from "node:assert/strict";
import test from "node:test";
import {
  buildPortalLabel,
  buildPortalPrompt,
  buildPortalRequest,
  defaultPortalMode,
} from "../src/portalGeneration";
import type { PanoramaScene } from "../src/portalWorld";

const scene: PanoramaScene = {
  description: "A moonlit harbor city with stone docks, lanterns, and a lighthouse.",
  image: "data:image/jpeg;base64,root",
  mode: "runpod",
  prompt:
    "true 2:1 equirectangular 360 panorama, moonlit harbor city, very long generated source prompt that should not be sent again for every portal continuation",
  size: "2048x1024",
  subtitle: "Ancient harbor",
  title: "Moonlit Harbor",
};

test("new generated portals are the default mode", () => {
  assert.equal(defaultPortalMode, "generate");
});

test("buildPortalPrompt keeps portal context without resending the full existing prompt", () => {
  const prompt = buildPortalPrompt({
    destination: "a narrow lantern alley behind the fish market",
    portalPosition: { yaw: 41.8, pitch: -7.5 },
    scene,
  });

  assert.match(prompt, /Moonlit Harbor/);
  assert.match(prompt, /moonlit harbor city/i);
  assert.match(prompt, /yaw 42 degrees/i);
  assert.match(prompt, /pitch -8 degrees/i);
  assert.match(prompt, /narrow lantern alley/i);
  assert.doesNotMatch(prompt, /reference image/i);
  assert.match(prompt, /true 2:1 equirectangular 360 panorama/i);
  assert.doesNotMatch(prompt, /very long generated source prompt/);
  assert.ok(prompt.length < 900);
});

test("buildPortalRequest returns a text-only Runpod generation request", () => {
  const request = buildPortalRequest({
    destination: "",
    portalPosition: { yaw: 12, pitch: 3 },
    scene,
  });

  assert.deepEqual(Object.keys(request).sort(), ["prompt"]);
  assert.match(request.prompt, /Continue naturally from the clicked view/);
  assert.doesNotMatch(request.prompt, /attached reference image/i);
});

test("buildPortalLabel creates short readable generated portal labels", () => {
  assert.equal(buildPortalLabel("a lantern alley behind the fish market, with tiny shops"), "Lantern alley");
  assert.equal(buildPortalLabel("a sunlit seed library through a glass bridge"), "Sunlit seed library");
  assert.equal(buildPortalLabel(""), "New Portal");
});
