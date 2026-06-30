import assert from "node:assert/strict";
import test from "node:test";
import {
  createPortalBuilderAdapter,
  createPortalBuilderAdapterFromEnv,
} from "../server/portal-builder-adapter.mjs";

test("mock adapter warms and progresses a world job to a ready WorldPacket", async () => {
  let now = Date.parse("2026-06-30T12:00:00.000Z");
  const adapter = createPortalBuilderAdapter({
    mode: "mock",
    now: () => new Date(now),
    mockTimings: {
      warmMs: 1_000,
      generationMs: 3_000,
    },
  });

  const warm = await adapter.warm();
  const created = await adapter.generateWorld({
    parentWorldId: "node-root",
    portalId: "portal-7",
    prompt: "a quiet cedar observatory above the clouds",
  });

  assert.equal(warm.mode, "mock");
  assert.equal(warm.status, "warming");
  assert.equal(created.status, "queued");
  assert.equal(created.world.prompt, "a quiet cedar observatory above the clouds");
  assert.equal(created.world.status, "queued");
  assert.equal(created.world.panoramaUrl, "");

  now += 500;
  const warming = await adapter.getJob(created.id);
  assert.equal(warming.status, "warming");
  assert.equal(warming.world.status, "warming");

  now += 1_000;
  const generating = await adapter.getJob(created.id);
  assert.equal(generating.status, "generating");
  assert.equal(generating.world.status, "generating");
  assert.equal(generating.metrics.coldStartSeconds, 1);

  now += 3_000;
  const ready = await adapter.getJob(created.id);
  assert.equal(ready.status, "ready");
  assert.equal(ready.world.status, "ready");
  assert.match(ready.world.id, /^world-/);
  assert.match(ready.world.panoramaUrl, /^data:image\/svg\+xml/);
  assert.equal(ready.world.metrics?.generationSeconds, 3);
  assert.equal(ready.world.metrics?.workerId, "mock-local");
  assert.equal(ready.input.portalId, "portal-7");
  assert.equal(ready.input.parentWorldId, "node-root");
});

test("missing mock jobs return a failed job state", async () => {
  const adapter = createPortalBuilderAdapter({ mode: "mock" });

  const missing = await adapter.getJob("job-missing");

  assert.equal(missing.id, "job-missing");
  assert.equal(missing.status, "failed");
  assert.match(missing.error, /not found/i);
});

test("mock adapter exposes a ready world artifact", async () => {
  let now = Date.parse("2026-06-30T12:00:00.000Z");
  const adapter = createPortalBuilderAdapter({
    mode: "mock",
    now: () => new Date(now),
    mockTimings: {
      warmMs: 1,
      generationMs: 1,
    },
  });
  await adapter.warm();
  const created = await adapter.generateWorld({ prompt: "a pearl archive under a frozen lake" });

  now += 10;
  const ready = await adapter.getJob(created.id);
  const artifact = await adapter.getArtifact(ready.world.id);

  assert.equal(artifact.contentType, "image/svg+xml");
  assert.match(artifact.body.toString("utf8"), /Mock World/);
});

test("env factory defaults to mock mode without Runpod credentials", async () => {
  const adapter = createPortalBuilderAdapterFromEnv({});
  const warm = await adapter.warm();

  assert.equal(warm.mode, "mock");
  assert.equal(warm.status, "warming");
});

test("runpod adapter posts warm and generate requests and maps a ready WorldPacket", async () => {
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const fetchMock = async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });

    if (String(url).endsWith("/warm")) {
      return jsonResponse({ id: "warm-1", status: "COLD_STARTING", workerId: "flash-a" });
    }

    if (String(url).endsWith("/generate")) {
      return jsonResponse({ id: "rp-job-1", status: "IN_QUEUE" });
    }

    if (String(url).endsWith("/jobs/rp-job-1")) {
      return jsonResponse({
        id: "rp-job-1",
        status: "COMPLETED",
        output: {
          worldPacket: {
            id: "world-rp-1",
            prompt: "a glass desert library",
            panoramaUrl: "https://cdn.example/world-rp-1.jpg",
            status: "ready",
            metrics: {
              generationSeconds: 2.4,
              workerId: "flash-a",
            },
          },
        },
      });
    }

    return jsonResponse({ error: "unexpected url" }, 404);
  };

  const adapter = createPortalBuilderAdapter({
    mode: "runpod",
    runpodBaseUrl: "https://runpod.example/api",
    runpodApiKey: "secret-token",
    fetch: fetchMock as typeof fetch,
  });

  const warm = await adapter.warm();
  const created = await adapter.generateWorld({ prompt: "a glass desert library" });
  const ready = await adapter.getJob(created.id);

  assert.equal(warm.mode, "runpod");
  assert.equal(warm.status, "warming");
  assert.equal(created.id, "rp-job-1");
  assert.equal(created.status, "queued");
  assert.equal(ready.status, "ready");
  assert.equal(ready.world.panoramaUrl, "https://cdn.example/world-rp-1.jpg");
  assert.equal(ready.world.metrics?.workerId, "flash-a");
  assert.equal(calls[0]?.init.method, "POST");
  assert.equal(calls[1]?.init.method, "POST");
  assert.equal(calls[2]?.init.method, "GET");
  assert.equal((calls[1]?.init.headers as Record<string, string>).Authorization, "Bearer secret-token");
  assert.doesNotMatch(JSON.stringify(warm), /secret-token/);
});

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}
