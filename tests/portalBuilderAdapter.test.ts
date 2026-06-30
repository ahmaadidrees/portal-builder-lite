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

test("runpod queue adapter submits Flash methods and maps completed world packets", async () => {
  const calls: Array<{ url: string; init: RequestInit; body: any }> = [];
  const fetchMock = async (url: string | URL | Request, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ url: String(url), init: init ?? {}, body });

    if (String(url).endsWith("/endpoint-123/run") && body?.input?.method === "ready") {
      return jsonResponse({ id: "ready-job-1", status: "IN_QUEUE" });
    }

    if (String(url).endsWith("/endpoint-123/run") && body?.input?.method === "generate") {
      return jsonResponse({ id: "rp-queue-job-1", status: "IN_QUEUE" });
    }

    if (String(url).endsWith("/endpoint-123/status/rp-queue-job-1")) {
      return jsonResponse({
        id: "rp-queue-job-1",
        status: "COMPLETED",
        output: {
          worldPacket: {
            id: "world-real-1",
            prompt: "a true 360 kelp forest classroom",
            panoramaUrl: "data:image/png;base64,abc123",
            status: "ready",
            metrics: {
              generationSeconds: 12.5,
              modelLoadSeconds: 47.1,
              workerId: "pod-real",
            },
          },
        },
      });
    }

    return jsonResponse({ error: "unexpected url" }, 404);
  };

  const adapter = createPortalBuilderAdapter({
    mode: "runpod-queue",
    runpodEndpointId: "endpoint-123",
    runpodApiKey: "secret-token",
    fetch: fetchMock as typeof fetch,
    random: () => 0.25,
  });

  const warm = await adapter.warm();
  const created = await adapter.generateWorld({
    parentWorldId: "node-root",
    portalId: "portal-1",
    prompt: "a true 360 kelp forest classroom",
  });
  const ready = await adapter.getJob(created.id);

  assert.equal(warm.mode, "runpod-queue");
  assert.equal(warm.status, "warming");
  assert.equal(created.id, "rp-queue-job-1");
  assert.equal(created.status, "queued");
  assert.equal(ready.status, "ready");
  assert.equal(ready.world.id, "world-real-1");
  assert.equal(ready.world.panoramaUrl, "data:image/png;base64,abc123");
  assert.equal(ready.world.metrics?.workerId, "pod-real");
  assert.equal(calls[0]?.body.input.method, "ready");
  assert.equal(calls[1]?.body.input.method, "generate");
  assert.equal(calls[1]?.body.input.input_data.context.parentWorldId, "node-root");
  assert.equal(calls[1]?.body.input.input_data.width, 1600);
  assert.equal(calls[1]?.body.input.input_data.height, 800);
  assert.equal(calls[1]?.body.input.input_data.numInferenceSteps, 4);
  assert.equal(calls[1]?.body.input.input_data.guidanceScale, 0);
  assert.equal(calls[1]?.body.input.input_data.seed, 536870911);
  assert.equal((calls[1]?.init.headers as Record<string, string>).Authorization, "Bearer secret-token");
  assert.doesNotMatch(JSON.stringify(warm), /secret-token/);
});

test("env factory selects runpod queue mode when endpoint id and API key exist", async () => {
  const adapter = createPortalBuilderAdapterFromEnv(
    {
      RUNPOD_FLASH_ENDPOINT_ID: "endpoint-123",
      RUNPOD_API_KEY: "secret-token",
    },
    {
      fetch: async () => jsonResponse({ id: "ready-job-1", status: "IN_QUEUE" }) as unknown as Promise<Response>,
    },
  );

  const warm = await adapter.warm();

  assert.equal(warm.mode, "runpod-queue");
  assert.equal(warm.status, "warming");
});

test("runpod queue adapter can receive endpoint id and API key after startup", async () => {
  const calls: Array<{ url: string; init: RequestInit; body: any }> = [];
  const fetchMock = async (url: string | URL | Request, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ url: String(url), init: init ?? {}, body });

    if (String(url).endsWith("/endpoint-late/run") && body?.input?.method === "generate") {
      return jsonResponse({ id: "late-job-1", status: "IN_QUEUE" });
    }

    return jsonResponse({ error: "unexpected url" }, 404);
  };

  const adapter = createPortalBuilderAdapter({
    mode: "runpod-queue",
    fetch: fetchMock as typeof fetch,
  });

  await assert.rejects(() => adapter.generateWorld({ prompt: "a bright portal arcade" }), /endpoint is off/i);

  adapter.setEndpointId("endpoint-late");
  adapter.setApiKey("secret-token");

  const created = await adapter.generateWorld({ prompt: "a bright portal arcade" });

  assert.equal(created.id, "late-job-1");
  assert.equal(calls[0]?.body.input.method, "generate");
  assert.equal((calls[0]?.init.headers as Record<string, string>).Authorization, "Bearer secret-token");
});

test("flash dev adapter calls local runsync routes and stores completed jobs", async () => {
  const calls: Array<{ url: string; init: RequestInit; body: any }> = [];
  const fetchMock = async (url: string | URL | Request, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
    calls.push({ url: String(url), init: init ?? {}, body });

    if (String(url).endsWith("/ready/runsync")) {
      return jsonResponse({
        output: {
          status: "ready",
          workerId: "flash-dev-worker",
          timings: {
            startedAt: "2026-06-30T12:00:00.000Z",
            completedAt: "2026-06-30T12:00:01.000Z",
            modelLoadSeconds: 1,
          },
        },
      });
    }

    if (String(url).endsWith("/generate/runsync")) {
      return jsonResponse({
        output: {
          worldPacket: {
            id: "world-flash-dev-1",
            prompt: "outside the Krusty Krab",
            panoramaUrl: "data:image/png;base64,realpng",
            status: "ready",
            metrics: {
              generationSeconds: 4,
              workerId: "flash-dev-worker",
            },
          },
        },
      });
    }

    return jsonResponse({ error: "unexpected url" }, 404);
  };

  const adapter = createPortalBuilderAdapter({
    mode: "flash-dev",
    flashDevBaseUrl: "http://localhost:8890",
    fetch: fetchMock as typeof fetch,
    random: () => 0.5,
  });

  const warm = await adapter.warm();
  const created = await adapter.generateWorld({ prompt: "outside the Krusty Krab" });
  const ready = await adapter.getJob(created.id);

  assert.equal(warm.mode, "flash-dev");
  assert.equal(warm.status, "ready");
  assert.equal(created.status, "ready");
  assert.equal(ready.world.id, "world-flash-dev-1");
  assert.equal(ready.world.panoramaUrl, "data:image/png;base64,realpng");
  assert.equal(calls[0]?.body && Object.keys(calls[0].body).length, 0);
  assert.equal(calls[1]?.body.input_data.prompt, "outside the Krusty Krab");
  assert.equal(calls[1]?.body.input_data.seed, 1073741823);
  assert.equal((calls[1]?.init.headers as Record<string, string>).Authorization, undefined);
});

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}
