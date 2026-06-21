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
  mode: "openai",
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
    includesReferenceImage: true,
    portalPosition: { yaw: 41.8, pitch: -7.5 },
    scene,
  });

  assert.match(prompt, /Moonlit Harbor/);
  assert.match(prompt, /moonlit harbor city/i);
  assert.match(prompt, /yaw 42 degrees/i);
  assert.match(prompt, /pitch -8 degrees/i);
  assert.match(prompt, /narrow lantern alley/i);
  assert.match(prompt, /reference image/i);
  assert.match(prompt, /true 2:1 equirectangular 360 panorama/i);
  assert.doesNotMatch(prompt, /very long generated source prompt/);
  assert.ok(prompt.length < 900);
});

test("buildPortalRequest only forwards a reference image when reference mode is active", () => {
  const referenceImage = "data:image/jpeg;base64,small-reference";

  const withReference = buildPortalRequest({
    accessCode: "class-code",
    destination: "",
    portalPosition: { yaw: 12, pitch: 3 },
    quality: "low",
    referenceImage,
    scene,
    useReference: true,
  });
  const withoutReference = buildPortalRequest({
    accessCode: "class-code",
    destination: "a glass observatory above the harbor",
    portalPosition: { yaw: 12, pitch: 3 },
    quality: "medium",
    referenceImage,
    scene,
    useReference: false,
  });

  assert.equal(withReference.accessCode, "class-code");
  assert.equal(withReference.quality, "low");
  assert.equal(withReference.referenceImage, referenceImage);
  assert.match(withReference.prompt, /Continue naturally from the clicked view/);
  assert.equal(withoutReference.quality, "medium");
  assert.equal(withoutReference.referenceImage, undefined);
  assert.match(withoutReference.prompt, /glass observatory/);
});

test("buildPortalRequest drops oversized reference images", () => {
  const oversizedReference = `data:image/jpeg;base64,${"a".repeat(700_001)}`;
  const request = buildPortalRequest({
    accessCode: "class-code",
    destination: "a lighthouse roof",
    portalPosition: { yaw: 0, pitch: 0 },
    quality: "low",
    referenceImage: oversizedReference,
    scene,
    useReference: true,
  });

  assert.equal(request.referenceImage, undefined);
  assert.doesNotMatch(request.prompt, /attached reference image/i);
});

test("buildPortalLabel creates short readable generated portal labels", () => {
  assert.equal(buildPortalLabel("a lantern alley behind the fish market, with tiny shops"), "Lantern alley");
  assert.equal(buildPortalLabel("a sunlit seed library through a glass bridge"), "Sunlit seed library");
  assert.equal(buildPortalLabel(""), "New Portal");
});
