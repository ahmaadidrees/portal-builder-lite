const defaultMockTimings = {
  warmMs: 1_200,
  generationMs: 2_800,
};

const defaultRunpodPaths = {
  warm: "/warm",
  generate: "/generate",
  jobTemplate: "/jobs/:id",
};

export function createPortalBuilderAdapterFromEnv(env = process.env, options = {}) {
  const requestedMode = normalizeMode(env.PORTAL_BUILDER_MODE || env.PORTAL_BUILDER_ADAPTER_MODE);
  const runpodBaseUrl = env.RUNPOD_FLASH_BASE_URL || env.RUNPOD_FLASH_ENDPOINT_URL || "";
  const runpodEndpointId = env.RUNPOD_FLASH_ENDPOINT_ID || env.RUNPOD_ENDPOINT_ID || "";
  const flashDevBaseUrl = env.PORTAL_FLASH_DEV_BASE_URL || env.FLASH_DEV_BASE_URL || "";
  const runpodApiKey = env.RUNPOD_FLASH_API_KEY || env.RUNPOD_API_KEY || "";
  const mode =
    requestedMode ||
    (flashDevBaseUrl ? "flash-dev" : runpodEndpointId && runpodApiKey ? "runpod-queue" : runpodBaseUrl && runpodApiKey ? "runpod" : "mock");

  return createPortalBuilderAdapter({
    ...options,
    mode,
    runpodBaseUrl,
    runpodEndpointId,
    flashDevBaseUrl,
    runpodApiKey,
    runpodApiBaseUrl: env.RUNPOD_API_BASE_URL || "https://api.runpod.ai/v2",
    runpodPaths: {
      warm: env.RUNPOD_FLASH_WARM_PATH || defaultRunpodPaths.warm,
      generate: env.RUNPOD_FLASH_GENERATE_PATH || defaultRunpodPaths.generate,
      jobTemplate: env.RUNPOD_FLASH_JOB_PATH_TEMPLATE || defaultRunpodPaths.jobTemplate,
    },
    runpodQueueDefaults: {
      width: readPositiveNumber(env.PORTAL_FLASH_WIDTH, 1600),
      height: readPositiveNumber(env.PORTAL_FLASH_HEIGHT, 800),
      numInferenceSteps: readPositiveNumber(env.PORTAL_FLASH_STEPS, 4),
      guidanceScale: readNonNegativeNumber(env.PORTAL_FLASH_GUIDANCE_SCALE, 0),
    },
    mockTimings: {
      warmMs: readPositiveNumber(env.PORTAL_MOCK_WARM_MS, defaultMockTimings.warmMs),
      generationMs: readPositiveNumber(env.PORTAL_MOCK_GENERATION_MS, defaultMockTimings.generationMs),
    },
  });
}

export function createPortalBuilderAdapter(options = {}) {
  const mode = normalizeMode(options.mode) || "mock";

  if (mode === "runpod") {
    return createRunpodAdapter(options);
  }

  if (mode === "runpod-queue") {
    return createRunpodQueueAdapter(options);
  }

  if (mode === "flash-dev") {
    return createFlashDevAdapter(options);
  }

  return createMockAdapter(options);
}

export function registerPortalBuilderRoutes(app, adapter) {
  app.post(
    "/api/warm",
    asyncRoute(async (_request, response) => {
      response.json(await adapter.warm());
    }),
  );

  app.post(
    ["/api/worlds", "/api/portals/generate"],
    asyncRoute(async (request, response) => {
      const input = parseGenerateInput(request.body);

      if (!input.prompt) {
        response.status(400).json({ error: "A world prompt is required." });
        return;
      }

      response.status(202).json(await adapter.generateWorld(input));
    }),
  );

  app.get(
    "/api/jobs/:id",
    asyncRoute(async (request, response) => {
      response.json(await adapter.getJob(request.params.id));
    }),
  );

  app.get(
    "/api/worlds/:id/artifact",
    asyncRoute(async (request, response) => {
      const artifact = await adapter.getArtifact?.(request.params.id);

      if (!artifact) {
        response.status(404).json({ error: "World artifact not found." });
        return;
      }

      response.type(artifact.contentType).send(artifact.body);
    }),
  );
}

function createMockAdapter(options) {
  const now = options.now || (() => new Date());
  const timings = { ...defaultMockTimings, ...(options.mockTimings || {}) };
  const jobs = new Map();
  let jobCounter = 0;
  let worldCounter = 0;
  let warmStartedAtMs = 0;

  return {
    async warm() {
      warmStartedAtMs = toMs(now());

      return {
        mode: "mock",
        status: "warming",
        metrics: {
          queuedAt: toIso(warmStartedAtMs),
          startedAt: toIso(warmStartedAtMs),
          workerId: "mock-local",
        },
      };
    },

    async generateWorld(input) {
      const createdAtMs = toMs(now());
      const jobId = `job-${++jobCounter}`;
      const worldId = `world-${++worldCounter}`;
      const normalizedInput = normalizeGenerateInput(input);
      const job = {
        id: jobId,
        input: normalizedInput,
        createdAtMs,
        warmStartedAtMs: warmStartedAtMs || createdAtMs,
        world: buildQueuedWorldPacket(worldId, normalizedInput.prompt, createdAtMs),
      };

      jobs.set(jobId, job);

      return buildJobResponse(job, "queued", toMs(now()), timings);
    },

    async getJob(id) {
      const job = jobs.get(id);

      if (!job) {
        return {
          id,
          status: "failed",
          error: "Job not found.",
          metrics: {},
        };
      }

      return buildJobResponse(job, computeMockStatus(job, toMs(now()), timings), toMs(now()), timings);
    },

    async getArtifact(worldId) {
      for (const job of jobs.values()) {
        const response = buildJobResponse(job, computeMockStatus(job, toMs(now()), timings), toMs(now()), timings);

        if (response.world?.id !== worldId || response.status !== "ready") {
          continue;
        }

        return dataUrlToArtifact(response.world.panoramaUrl);
      }

      return null;
    },
  };
}

function createRunpodAdapter(options) {
  const baseUrl = trimTrailingSlash(options.runpodBaseUrl || "");
  const apiKey = options.runpodApiKey || "";
  const fetchImpl = options.fetch || globalThis.fetch;
  const paths = { ...defaultRunpodPaths, ...(options.runpodPaths || {}) };

  if (!baseUrl) {
    throw new Error("RUNPOD_FLASH_BASE_URL or RUNPOD_FLASH_ENDPOINT_URL is required for runpod mode.");
  }

  if (!apiKey) {
    throw new Error("RUNPOD_FLASH_API_KEY is required for runpod mode.");
  }

  if (typeof fetchImpl !== "function") {
    throw new Error("A fetch implementation is required for runpod mode.");
  }

  return {
    async warm() {
      const payload = await requestJson(fetchImpl, buildUrl(baseUrl, paths.warm), {
        method: "POST",
        apiKey,
        body: {},
      });
      const status = normalizeJobStatus(payload.status);

      return {
        mode: "runpod",
        id: asString(payload.id || payload.jobId || payload.requestId, ""),
        status: status === "queued" ? "warming" : status,
        metrics: cleanObject({
          queuedAt: asString(payload.queuedAt, ""),
          startedAt: asString(payload.startedAt, ""),
          coldStartSeconds: asNumber(payload.coldStartSeconds),
          modelLoadSeconds: asNumber(payload.modelLoadSeconds),
          workerId: asString(payload.workerId || payload.worker_id, ""),
        }),
      };
    },

    async generateWorld(input) {
      const normalizedInput = normalizeGenerateInput(input);
      const payload = await requestJson(fetchImpl, buildUrl(baseUrl, paths.generate), {
        method: "POST",
        apiKey,
        body: normalizedInput,
      });
      const id = asString(payload.id || payload.jobId || payload.requestId, "");

      if (!id) {
        throw new Error("Runpod generate response did not include a job id.");
      }

      return {
        id,
        status: normalizeJobStatus(payload.status),
        input: normalizedInput,
        world: buildQueuedWorldPacket(
          asString(payload.worldId || payload.world?.id, `world-${id}`),
          normalizedInput.prompt,
          Date.now(),
        ),
        metrics: cleanObject({
          queuedAt: asString(payload.queuedAt, ""),
          workerId: asString(payload.workerId || payload.worker_id, ""),
        }),
      };
    },

    async getJob(id) {
      const payload = await requestJson(fetchImpl, buildUrl(baseUrl, paths.jobTemplate.replace(":id", encodeURIComponent(id))), {
        method: "GET",
        apiKey,
      });
      const status = normalizeJobStatus(payload.status);
      const output = payload.output || payload.result || {};
      const world = normalizeWorldPacket(output.worldPacket || payload.worldPacket || output.world || payload.world, status, id);

      return {
        id: asString(payload.id || payload.jobId || id, id),
        status,
        input: payload.input || {},
        world,
        error: status === "failed" ? asString(payload.error || output.error, "Runpod job failed.") : undefined,
        metrics: cleanObject({
          queuedAt: asString(payload.queuedAt || world?.metrics?.queuedAt, ""),
          startedAt: asString(payload.startedAt || world?.metrics?.startedAt, ""),
          completedAt: asString(payload.completedAt || world?.metrics?.completedAt, ""),
          coldStartSeconds: asNumber(payload.coldStartSeconds || world?.metrics?.coldStartSeconds),
          modelLoadSeconds: asNumber(payload.modelLoadSeconds || world?.metrics?.modelLoadSeconds),
          generationSeconds: asNumber(payload.generationSeconds || world?.metrics?.generationSeconds),
          workerId: asString(payload.workerId || payload.worker_id || world?.metrics?.workerId, ""),
        }),
      };
    },
  };
}

function createRunpodQueueAdapter(options) {
  let endpointId = asString(options.runpodEndpointId, "").trim();
  let apiKey = options.runpodApiKey || "";
  const apiBaseUrl = trimTrailingSlash(options.runpodApiBaseUrl || "https://api.runpod.ai/v2");
  const fetchImpl = options.fetch || globalThis.fetch;
  const random = typeof options.random === "function" ? options.random : Math.random;
  const generationDefaults = {
    width: 1600,
    height: 800,
    numInferenceSteps: 4,
    guidanceScale: 0,
    ...(options.runpodQueueDefaults || {}),
  };
  const inputsByJobId = new Map();

  if (typeof fetchImpl !== "function") {
    throw new Error("A fetch implementation is required for runpod-queue mode.");
  }

  return {
    getEndpointId() {
      return endpointId;
    },

    setEndpointId(nextEndpointId) {
      endpointId = asString(nextEndpointId, "").trim();
    },

    setApiKey(nextApiKey) {
      apiKey = asString(nextApiKey, "").trim();
    },

    async warm() {
      assertRunpodQueueEndpoint(endpointId);
      assertRunpodQueueApiKey(apiKey);
      const payload = await runpodQueueRun(fetchImpl, apiBaseUrl, endpointId, apiKey, { method: "ready" });
      const status = normalizeJobStatus(payload.status);

      return {
        mode: "runpod-queue",
        id: asString(payload.id, ""),
        status: status === "queued" ? "warming" : status,
        metrics: cleanObject({
          queuedAt: asString(payload.createdAt || payload.queuedAt, ""),
        }),
      };
    },

    async generateWorld(input) {
      assertRunpodQueueEndpoint(endpointId);
      assertRunpodQueueApiKey(apiKey);
      const normalizedInput = normalizeGenerateInput(input);
      const request = buildRunpodQueueGenerateInput(normalizedInput, generationDefaults, random);
      const payload = await runpodQueueRun(fetchImpl, apiBaseUrl, endpointId, apiKey, {
        method: "generate",
        input_data: request,
      });
      const id = asString(payload.id, "");

      if (!id) {
        throw new Error("Runpod queue generate response did not include a job id.");
      }

      inputsByJobId.set(id, normalizedInput);

      return {
        id,
        status: normalizeJobStatus(payload.status),
        input: normalizedInput,
        world: buildQueuedWorldPacket(`world-${id}`, normalizedInput.prompt, Date.now()),
        metrics: cleanObject({
          queuedAt: asString(payload.createdAt || payload.queuedAt, ""),
        }),
      };
    },

    async getJob(id) {
      assertRunpodQueueEndpoint(endpointId);
      assertRunpodQueueApiKey(apiKey);
      const payload = await requestJson(fetchImpl, buildUrl(apiBaseUrl, `/${encodeURIComponent(endpointId)}/status/${encodeURIComponent(id)}`), {
        method: "GET",
        apiKey,
      });
      const status = normalizeJobStatus(payload.status);
      const output = payload.output && typeof payload.output === "object" ? payload.output : {};
      const world = normalizeWorldPacket(output.worldPacket || output.world, status, id);
      const error = asString(payload.error || output.error, "");

      if (status === "ready" && !world.panoramaUrl) {
        return {
          id,
          status: "failed",
          input: inputsByJobId.get(id) || {},
          world,
          error: "Runpod job completed without a browser-loadable panoramaUrl.",
          metrics: {},
        };
      }

      return {
        id,
        status,
        input: inputsByJobId.get(id) || payload.input || {},
        world,
        error: status === "failed" ? error || "Runpod queue job failed." : undefined,
        metrics: cleanObject({
          queuedAt: asString(payload.createdAt || world?.metrics?.queuedAt, ""),
          startedAt: asString(payload.startedAt || world?.metrics?.startedAt, ""),
          completedAt: asString(payload.completedAt || world?.metrics?.completedAt, ""),
          coldStartSeconds: asNumber(world?.metrics?.coldStartSeconds),
          modelLoadSeconds: asNumber(world?.metrics?.modelLoadSeconds),
          generationSeconds: asNumber(world?.metrics?.generationSeconds),
          workerId: asString(world?.metrics?.workerId, ""),
        }),
      };
    },
  };
}

function assertRunpodQueueEndpoint(endpointId) {
  if (!endpointId) {
    throw new Error("Runpod GPU endpoint is off. Turn it on before generating on the paid path.");
  }
}

function assertRunpodQueueApiKey(apiKey) {
  if (!apiKey) {
    throw new Error("Runpod API key is not loaded. Start the GPU from the runtime controls or export RUNPOD_API_KEY.");
  }
}

function createFlashDevAdapter(options) {
  const baseUrl = trimTrailingSlash(options.flashDevBaseUrl || "");
  const fetchImpl = options.fetch || globalThis.fetch;
  const random = typeof options.random === "function" ? options.random : Math.random;
  const generationDefaults = {
    width: 1600,
    height: 800,
    numInferenceSteps: 4,
    guidanceScale: 0,
    ...(options.runpodQueueDefaults || {}),
  };
  const jobs = new Map();

  if (!baseUrl) {
    throw new Error("PORTAL_FLASH_DEV_BASE_URL or FLASH_DEV_BASE_URL is required for flash-dev mode.");
  }

  if (typeof fetchImpl !== "function") {
    throw new Error("A fetch implementation is required for flash-dev mode.");
  }

  return {
    async warm() {
      const payload = await requestJson(fetchImpl, buildUrl(baseUrl, "/portal_flash_worker/worker/ready/runsync"), {
        method: "POST",
        body: {},
      });
      const output = normalizeFlashDevOutput(payload);

      return {
        mode: "flash-dev",
        status: output.status === "ready" ? "ready" : normalizeJobStatus(output.status),
        metrics: cleanObject({
          startedAt: asString(output.timings?.startedAt, ""),
          completedAt: asString(output.timings?.completedAt, ""),
          modelLoadSeconds: asNumber(output.timings?.modelLoadSeconds),
          workerId: asString(output.workerId, ""),
        }),
      };
    },

    async generateWorld(input) {
      const normalizedInput = normalizeGenerateInput(input);
      const request = buildRunpodQueueGenerateInput(normalizedInput, generationDefaults, random);
      const payload = await requestJson(fetchImpl, buildUrl(baseUrl, "/portal_flash_worker/worker/generate/runsync"), {
        method: "POST",
        body: { input_data: request },
      });
      const output = normalizeFlashDevOutput(payload);
      const world = normalizeWorldPacket(output.worldPacket || output.world, "ready", output.worldPacket?.id || `flash-dev-${jobs.size + 1}`);
      const job = {
        id: asString(world.id, `flash-dev-${jobs.size + 1}`),
        status: world.panoramaUrl ? "ready" : "failed",
        input: normalizedInput,
        world,
        error: world.panoramaUrl ? undefined : asString(output.error, "Flash dev generation did not return a panoramaUrl."),
        metrics: world.metrics || {},
      };

      jobs.set(job.id, job);

      return job;
    },

    async getJob(id) {
      return (
        jobs.get(id) || {
          id,
          status: "failed",
          error: "Job not found.",
          metrics: {},
        }
      );
    },
  };
}

function normalizeFlashDevOutput(payload) {
  if (payload?.output && typeof payload.output === "object") {
    return payload.output;
  }

  if (payload?.result && typeof payload.result === "object") {
    return payload.result;
  }

  return payload && typeof payload === "object" ? payload : {};
}

function buildRunpodQueueGenerateInput(input, defaults, random = Math.random) {
  return cleanObject({
    prompt: input.prompt,
    context: cleanObject({
      parentWorldId: input.parentWorldId,
      portalId: input.portalId,
    }),
    jobId: input.portalId || input.parentWorldId ? `${input.parentWorldId || "root"}:${input.portalId || "world"}` : undefined,
    parentWorldId: input.parentWorldId,
    portalId: input.portalId,
    seed: resolveSeed(input.seed, random),
    width: defaults.width,
    height: defaults.height,
    numInferenceSteps: defaults.numInferenceSteps,
    guidanceScale: defaults.guidanceScale,
  });
}

async function runpodQueueRun(fetchImpl, apiBaseUrl, endpointId, apiKey, input) {
  return requestJson(fetchImpl, buildUrl(apiBaseUrl, `/${encodeURIComponent(endpointId)}/run`), {
    method: "POST",
    apiKey,
    body: { input },
  });
}

function buildJobResponse(job, status, nowMs, timings) {
  const metrics = buildMockMetrics(job, status, nowMs, timings);
  const world =
    status === "ready"
      ? {
          ...job.world,
          status,
          panoramaUrl: job.world.panoramaUrl || buildMockPanorama(job.input.prompt),
          metrics,
        }
      : {
          ...job.world,
          status,
          metrics,
        };

  return {
    id: job.id,
    status,
    input: job.input,
    world,
    metrics,
  };
}

function computeMockStatus(job, nowMs, timings) {
  const warmReadyAtMs = job.warmStartedAtMs + timings.warmMs;
  const generationReadyAtMs = warmReadyAtMs + timings.generationMs;

  if (nowMs < warmReadyAtMs) {
    return "warming";
  }

  if (nowMs < generationReadyAtMs) {
    return "generating";
  }

  return "ready";
}

function buildMockMetrics(job, status, nowMs, timings) {
  const warmReadyAtMs = job.warmStartedAtMs + timings.warmMs;
  const completedAtMs = warmReadyAtMs + timings.generationMs;

  return cleanObject({
    queuedAt: toIso(job.createdAtMs),
    startedAt: status === "queued" || status === "warming" ? undefined : toIso(warmReadyAtMs),
    completedAt: status === "ready" ? toIso(Math.max(completedAtMs, nowMs)) : undefined,
    coldStartSeconds: status === "queued" ? undefined : roundSeconds(timings.warmMs),
    modelLoadSeconds: status === "queued" ? undefined : 0,
    generationSeconds: status === "ready" ? roundSeconds(timings.generationMs) : undefined,
    workerId: "mock-local",
  });
}

function buildQueuedWorldPacket(id, prompt, queuedAtMs) {
  return {
    id,
    prompt,
    panoramaUrl: "",
    status: "queued",
    metrics: {
      queuedAt: toIso(queuedAtMs),
    },
  };
}

function normalizeWorldPacket(candidate, status, jobId) {
  if (candidate && typeof candidate === "object") {
    return {
      id: asString(candidate.id, `world-${jobId}`),
      prompt: asString(candidate.prompt, ""),
      panoramaUrl: asString(candidate.panoramaUrl || candidate.imageUrl || candidate.image_url || candidate.url, ""),
      status: normalizeJobStatus(candidate.status || status),
      metrics: cleanObject(candidate.metrics || {}),
      depthUrl: asOptionalString(candidate.depthUrl),
      splatUrl: asOptionalString(candidate.splatUrl),
    };
  }

  return {
    id: `world-${jobId}`,
    prompt: "",
    panoramaUrl: "",
    status,
    metrics: {},
  };
}

function normalizeGenerateInput(input) {
  return {
    prompt: asString(input?.prompt, "").trim(),
    parentWorldId: asOptionalString(input?.parentWorldId),
    portalId: asOptionalString(input?.portalId),
    seed: normalizeSeed(input?.seed),
  };
}

function parseGenerateInput(body) {
  return normalizeGenerateInput({
    prompt: body?.prompt,
    parentWorldId: body?.parentWorldId || body?.sourceWorldId,
    portalId: body?.portalId,
    seed: body?.seed,
  });
}

async function requestJson(fetchImpl, url, { method, apiKey, body }) {
  const init = {
    method,
    headers: {
      "Content-Type": "application/json",
    },
  };

  if (apiKey) {
    init.headers.Authorization = `Bearer ${apiKey}`;
  }

  if (body !== undefined && method !== "GET") {
    init.body = JSON.stringify(body);
  }

  const response = await fetchImpl(url, init);
  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(payload?.error || payload?.message || `Runpod request failed with status ${response.status}.`);
  }

  return payload;
}

function normalizeJobStatus(status) {
  const normalized = asString(status, "queued").trim().toLowerCase().replace(/[\s-]+/g, "_");

  if (["completed", "complete", "ready", "succeeded", "success"].includes(normalized)) {
    return "ready";
  }

  if (["failed", "error", "cancelled", "canceled", "timed_out", "timeout"].includes(normalized)) {
    return "failed";
  }

  if (["cold_starting", "warming", "warming_up", "loading", "starting"].includes(normalized)) {
    return "warming";
  }

  if (["in_progress", "running", "generating", "processing"].includes(normalized)) {
    return "generating";
  }

  return "queued";
}

function normalizeMode(mode) {
  const normalized = asString(mode, "").trim().toLowerCase();
  return normalized === "runpod" || normalized === "runpod-queue" || normalized === "flash-dev" || normalized === "mock" ? normalized : "";
}

function buildUrl(baseUrl, routePath) {
  return `${baseUrl}${routePath.startsWith("/") ? routePath : `/${routePath}`}`;
}

function trimTrailingSlash(value) {
  return asString(value, "").replace(/\/+$/, "");
}

function asyncRoute(handler) {
  return (request, response, next) => {
    Promise.resolve(handler(request, response, next)).catch(next);
  };
}

function dataUrlToArtifact(dataUrl) {
  const base64Match = asString(dataUrl, "").match(/^data:([^;,]+)(?:;charset=[^;,]+)?;base64,(.+)$/i);

  if (base64Match) {
    return {
      contentType: base64Match[1],
      body: Buffer.from(base64Match[2], "base64"),
    };
  }

  const textMatch = asString(dataUrl, "").match(/^data:([^;,]+)(?:;charset=[^;,]+)?,(.+)$/i);

  if (!textMatch) {
    return null;
  }

  return {
    contentType: textMatch[1],
    body: Buffer.from(decodeURIComponent(textMatch[2]), "utf8"),
  };
}

function buildMockPanorama(prompt) {
  const hue = Array.from(prompt).reduce((total, char) => total + char.charCodeAt(0), 0) % 360;
  const encoded = encodeURIComponent(`
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2048 1024">
      <defs>
        <linearGradient id="sky" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="hsl(${hue}, 72%, 86%)" />
          <stop offset="35%" stop-color="hsl(${(hue + 54) % 360}, 82%, 73%)" />
          <stop offset="65%" stop-color="hsl(${(hue + 108) % 360}, 72%, 68%)" />
          <stop offset="100%" stop-color="hsl(${hue}, 72%, 86%)" />
        </linearGradient>
      </defs>
      <rect width="2048" height="1024" fill="url(#sky)" />
      <path d="M0 608 C256 520 420 552 640 596 C922 652 1108 632 1320 548 C1582 444 1800 514 2048 456 L2048 1024 L0 1024 Z" fill="rgba(15,118,110,0.28)" />
      <path d="M0 740 C220 646 438 666 660 724 C938 796 1196 746 1450 668 C1682 596 1840 616 2048 684 L2048 1024 L0 1024 Z" fill="rgba(8,47,73,0.24)" />
      <circle cx="1040" cy="260" r="98" fill="rgba(255,255,255,0.38)" />
      <text x="88" y="126" fill="#082f49" fill-opacity="0.86" font-size="70" font-family="Georgia, serif">Mock World</text>
      <text x="88" y="184" fill="#134e4a" fill-opacity="0.78" font-size="30" font-family="Helvetica, Arial, sans-serif">${escapeXml(prompt.slice(0, 120))}</text>
    </svg>
  `);

  return `data:image/svg+xml;charset=UTF-8,${encoded}`;
}

function readPositiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function readNonNegativeNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : fallback;
}

function roundSeconds(ms) {
  return Math.round((ms / 1_000) * 100) / 100;
}

function toMs(value) {
  return value instanceof Date ? value.getTime() : new Date(value).getTime();
}

function toIso(ms) {
  return new Date(ms).toISOString();
}

function asString(value, fallback) {
  return typeof value === "string" ? value : fallback;
}

function asOptionalString(value) {
  const string = asString(value, "").trim();
  return string || undefined;
}

function asNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function normalizeSeed(value) {
  if (value === undefined || value === null || value === "") {
    return undefined;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) ? Math.max(0, Math.min(2_147_483_647, Math.floor(parsed))) : undefined;
}

function resolveSeed(seed, random) {
  const normalized = normalizeSeed(seed);

  if (normalized !== undefined) {
    return normalized;
  }

  const value = Number(random());

  return Math.max(0, Math.min(2_147_483_647, Math.floor((Number.isFinite(value) ? value : Math.random()) * 2_147_483_647)));
}

function cleanObject(value) {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== ""));
}

function escapeXml(value) {
  return asString(value, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
