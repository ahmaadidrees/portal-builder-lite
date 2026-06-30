import fs from "node:fs";
import { spawn } from "node:child_process";

const defaultApiBaseUrl = "https://api.runpod.ai/v2";
const defaultDeployTimeoutMs = 8 * 60 * 1000;
const defaultReadyTimeoutMs = 5 * 60 * 1000;
const defaultStopTimeoutMs = 3 * 60 * 1000;
const defaultSdxl360ModelId = "stabilityai/stable-diffusion-xl-base-1.0";
const defaultSdxl360ModelLabel = "SDXL Lightning 360";
const defaultSdxl360LoraId = "artificialguybr/360Redmond";
const defaultSdxl360LoraWeight = "View360.safetensors";
const defaultLightningModelId = "ByteDance/SDXL-Lightning";
const defaultLightningWeight = "sdxl_lightning_4step_unet.safetensors";
const defaultGpuGroup = "AMPERE_24";
const defaultCacheRoot = "";
const defaultVolumeName = "";
const defaultVolumeSizeGb = "";
const defaultQwenRuntimeMode = "";

export function createPortalRuntimeController(options = {}) {
  const env = options.env || process.env;
  const adapter = options.adapter;
  const fetchImpl = options.fetch || globalThis.fetch;
  const runCommand = options.runCommand || defaultRunCommand;
  const now = options.now || (() => new Date());
  const mode = inferMode(env);
  const endpointName = asString(env.PORTAL_FLASH_ENDPOINT_NAME || env.PORTAL_RUNTIME_ENDPOINT_NAME, "portal-builder-lite-pano-worker");
  const workerDir = asString(env.PORTAL_FLASH_WORKER_DIR || env.PORTAL_RUNTIME_WORKER_DIR, "");
  const envFile = asString(env.PORTAL_FLASH_ENV_FILE || env.PORTAL_RUNTIME_ENV_FILE, "");
  const appName = asString(env.PORTAL_FLASH_APP_NAME || env.PORTAL_RUNTIME_APP_NAME, "portal_builder_lite_worker");
  const deploymentEnv = asString(env.PORTAL_FLASH_DEPLOY_ENV || env.PORTAL_RUNTIME_DEPLOY_ENV, "production");
  const pythonVersion = asString(env.PORTAL_FLASH_PYTHON_VERSION, "3.12");
  const modelId = asString(env.PORTAL_FLASH_MODEL_ID, defaultSdxl360ModelId);
  const modelLabel = asString(env.PORTAL_FLASH_MODEL_LABEL, defaultSdxl360ModelLabel);
  const loraId = asString(env.PORTAL_FLASH_LORA_ID, defaultSdxl360LoraId);
  const loraWeight = asString(env.PORTAL_FLASH_LORA_WEIGHT, defaultSdxl360LoraWeight);
  const lightningModelId = asString(env.PORTAL_FLASH_LIGHTNING_MODEL_ID, defaultLightningModelId);
  const lightningWeight = asString(env.PORTAL_FLASH_LIGHTNING_WEIGHT, defaultLightningWeight);
  const gpuGroup = asNonEmptyString(env.PORTAL_FLASH_GPU_GROUP, defaultGpuGroup);
  const volumeName = asString(env.PORTAL_FLASH_VOLUME_NAME, defaultVolumeName);
  const createVolume = asString(env.PORTAL_FLASH_CREATE_VOLUME, "0");
  const volumeSizeGb = asString(env.PORTAL_FLASH_VOLUME_SIZE_GB, defaultVolumeSizeGb);
  const cacheRoot = asString(env.PORTAL_FLASH_CACHE_ROOT, defaultCacheRoot);
  const qwenRuntimeMode = asString(env.PORTAL_FLASH_QWEN_RUNTIME_MODE, defaultQwenRuntimeMode);
  const controlEnabled = env.PORTAL_RUNTIME_ENABLE_CLI === "1" && mode === "runpod-queue";
  const initialEndpointId = adapter?.getEndpointId?.() || "";
  let activeStartPromise = null;
  let activeStartAbortController = null;
  let activeStopPromise = null;
  let runtimeState =
    mode === "mock"
      ? {
          state: "mock",
          detail: "Mock mode is active. No Runpod GPU is running.",
          billingActive: false,
        }
      : initialEndpointId
        ? {
            state: "warm",
            detail: "An endpoint id is configured. Stop the GPU here when you are done testing.",
            billingActive: true,
          }
        : {
            state: "off",
            detail: controlEnabled ? "GPU is off. Turn it on before generating on the paid path." : buildDisabledDetail(mode, workerDir),
            billingActive: false,
          };
  let lastReady = null;
  let updatedAt = toIso(now());

  function status() {
    const endpointId = adapter?.getEndpointId?.() || "";
    const state = runtimeState.state;

    return {
      mode,
      state,
      billingActive: Boolean(runtimeState.billingActive),
      canStart: controlEnabled && !["mock", "deploying", "loading-model", "warm", "stopping"].includes(state),
      canStop: controlEnabled && (Boolean(endpointId) || Boolean(runtimeState.billingActive)) && !["mock", "off", "stopping"].includes(state),
      endpointId,
      endpointName,
      modelId,
      modelLabel,
      gpuGroup,
      cacheRoot,
      cacheVolumeName: volumeName,
      lightningModelId,
      lightningWeight,
      qwenRuntimeMode,
      detail: runtimeState.detail,
      lastReady,
      updatedAt,
    };
  }

  async function start() {
    if (mode === "mock") {
      setState("mock", "Mock mode is active. No Runpod GPU is running.", false);
      return status();
    }

    if (!controlEnabled) {
      setState("error", buildDisabledDetail(mode, workerDir), false);
      return status();
    }

    if (activeStartPromise || ["deploying", "loading-model", "warm"].includes(runtimeState.state)) {
      return status();
    }

    let runtimeEnv;
    try {
      runtimeEnv = buildRuntimeEnv(env, envFile, {
        PORTAL_FLASH_MOCK: "0",
        PORTAL_FLASH_MODEL_ID: modelId,
        PORTAL_FLASH_MODEL_LABEL: modelLabel,
        PORTAL_FLASH_LORA_ID: loraId,
        PORTAL_FLASH_LORA_WEIGHT: loraWeight,
        PORTAL_FLASH_DISABLE_LORA: loraId ? "0" : "1",
        PORTAL_FLASH_LIGHTNING_MODEL_ID: lightningModelId,
        PORTAL_FLASH_LIGHTNING_WEIGHT: lightningWeight,
        PORTAL_FLASH_DISABLE_LIGHTNING: lightningModelId && lightningWeight ? "0" : "1",
        PORTAL_FLASH_GPU_GROUP: gpuGroup,
        PORTAL_FLASH_VOLUME_NAME: volumeName,
        PORTAL_FLASH_CREATE_VOLUME: createVolume,
        PORTAL_FLASH_VOLUME_SIZE_GB: volumeSizeGb,
        PORTAL_FLASH_CACHE_ROOT: cacheRoot,
        PORTAL_FLASH_QWEN_RUNTIME_MODE: qwenRuntimeMode,
      });
      assertRuntimeConfig(runtimeEnv, workerDir);
      adapter?.setApiKey?.(runtimeEnv.RUNPOD_FLASH_API_KEY || runtimeEnv.RUNPOD_API_KEY || "");
    } catch (error) {
      setState("error", error instanceof Error ? error.message : "Runtime configuration is incomplete.", false);
      return status();
    }

    setState("deploying", "Deploying Runpod endpoint. Billing starts once the endpoint is provisioned.", true);
    activeStartAbortController = new AbortController();
    activeStartPromise = deployAndWarm(runtimeEnv, activeStartAbortController.signal).finally(() => {
      activeStartPromise = null;
      activeStartAbortController = null;
    });
    void activeStartPromise;

    return status();
  }

  async function stop() {
    if (mode === "mock") {
      setState("mock", "Mock mode is active. No Runpod GPU is running.", false);
      return status();
    }

    if (!controlEnabled) {
      setState("error", buildDisabledDetail(mode, workerDir), false);
      return status();
    }

    if (activeStopPromise || runtimeState.state === "stopping") {
      return status();
    }

    let runtimeEnv;
    try {
      runtimeEnv = buildRuntimeEnv(env, envFile, {});
      assertRuntimeConfig(runtimeEnv, workerDir);
    } catch (error) {
      setState("error", error instanceof Error ? error.message : "Runtime configuration is incomplete.", false);
      return status();
    }

    if (activeStartAbortController) {
      activeStartAbortController.abort();
    }

    setState("stopping", "Stopping the Runpod endpoint. Billing may continue until undeploy finishes.", true);
    activeStopPromise = stopEndpoint(runtimeEnv).finally(() => {
      activeStopPromise = null;
    });
    void activeStopPromise;

    return status();
  }

  async function deployAndWarm(runtimeEnv, signal) {
    try {
      const deployResult = await runDeploy(runtimeEnv, signal);
      const endpointId = parseRunpodEndpointId(`${deployResult.stdout}\n${deployResult.stderr}`);

      if (!endpointId) {
        throw new Error("Flash deploy finished but no Runpod endpoint id was found in the output.");
      }

      adapter?.setEndpointId?.(endpointId);
      setState("loading-model", "Endpoint is live. Loading the image model before generation.", true);

      const readyOutput = await readyEndpoint({
        endpointId,
        runtimeEnv,
        fetchImpl,
        signal,
        timeoutMs: readPositiveNumber(env.PORTAL_RUNTIME_READY_TIMEOUT_MS, defaultReadyTimeoutMs),
      });
      lastReady = cleanObject({
        status: asString(readyOutput.status, "ready"),
        modelReady: readyOutput.modelReady === true ? true : undefined,
        modelId: asString(readyOutput.modelId || readyOutput.model?.modelId, modelId),
        workerId: asString(readyOutput.workerId, ""),
        modelLoadSeconds: asNumber(readyOutput.timings?.modelLoadSeconds || readyOutput.modelLoadSeconds),
      });
      setState("warm", "GPU and model are warm. Keep it on for fast follow-up generations; stop it to end billing.", true);
    } catch (error) {
      if (isAbortError(error) || signal?.aborted) {
        if (runtimeState.state !== "stopping" && runtimeState.state !== "off") {
          setState("off", "GPU start was cancelled before the endpoint became warm.", false);
        }
        return;
      }

      setState("error", error instanceof Error ? error.message : "Could not start the Runpod endpoint.", false);
    }
  }

  async function stopEndpoint(runtimeEnv) {
    try {
      await runCommand({
        command: "uv",
        args: ["run", "--extra", "flash", "flash", "undeploy", endpointName, "--force"],
        cwd: workerDir,
        env: runtimeEnv,
        timeoutMs: readPositiveNumber(env.PORTAL_RUNTIME_STOP_TIMEOUT_MS, defaultStopTimeoutMs),
      });
      await runCommand({
        command: "uv",
        args: ["run", "--extra", "flash", "flash", "undeploy", "list"],
        cwd: workerDir,
        env: runtimeEnv,
        timeoutMs: readPositiveNumber(env.PORTAL_RUNTIME_STOP_TIMEOUT_MS, defaultStopTimeoutMs),
      }).catch(() => undefined);

      adapter?.setEndpointId?.("");
      lastReady = null;
      setState("off", "GPU is off. Turn it on before the next paid generation.", false);
    } catch (error) {
      setState("error", error instanceof Error ? error.message : "Could not stop the Runpod endpoint.", true);
    }
  }

  async function runDeploy(runtimeEnv, signal) {
    return runCommand({
      command: "uv",
      args: [
        "run",
        "--extra",
        "flash",
        "flash",
        "deploy",
        "--app",
        appName,
        "--env",
        deploymentEnv,
        "--python-version",
        pythonVersion,
        "--no-deps",
      ],
      cwd: workerDir,
      env: runtimeEnv,
      signal,
      timeoutMs: readPositiveNumber(env.PORTAL_RUNTIME_DEPLOY_TIMEOUT_MS, defaultDeployTimeoutMs),
    });
  }

  function setState(state, detail, billingActive) {
    runtimeState = { state, detail, billingActive };
    updatedAt = toIso(now());
  }

  return {
    start,
    status,
    stop,
  };
}

export function registerPortalRuntimeRoutes(app, controller) {
  app.get("/api/runtime", (_request, response) => {
    response.json(controller.status());
  });

  app.post(
    "/api/runtime/start",
    asyncRoute(async (_request, response) => {
      response.status(202).json(await controller.start());
    }),
  );

  app.post(
    "/api/runtime/stop",
    asyncRoute(async (_request, response) => {
      response.status(202).json(await controller.stop());
    }),
  );
}

export function parseRunpodEndpointId(output) {
  const urlMatch = asString(output, "").match(/api\.runpod\.ai\/v2\/([a-z0-9-]+)\/runsync/i);

  if (urlMatch?.[1]) {
    return urlMatch[1];
  }

  const idMatch = asString(output, "").match(/\bendpoint(?:\s+id)?\b[^a-z0-9-]*([a-z0-9-]{6,})/i);

  return idMatch?.[1] || "";
}

async function readyEndpoint({ endpointId, runtimeEnv, fetchImpl, signal, timeoutMs }) {
  const apiKey = runtimeEnv.RUNPOD_FLASH_API_KEY || runtimeEnv.RUNPOD_API_KEY || "";
  const apiBaseUrl = trimTrailingSlash(runtimeEnv.RUNPOD_API_BASE_URL || defaultApiBaseUrl);
  const controller = new AbortController();
  const abortReady = () => controller.abort();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    if (signal?.aborted) {
      throw new Error("Runpod start was cancelled.");
    }

    signal?.addEventListener("abort", abortReady, { once: true });
    const readyJob = await requestRunpodJson(fetchImpl, `${apiBaseUrl}/${encodeURIComponent(endpointId)}/run`, {
      apiKey,
      body: { input: { method: "ready" } },
      method: "POST",
      signal: controller.signal,
    });
    const readyJobId = asString(readyJob.id || readyJob.jobId, "");

    if (!readyJobId) {
      return normalizeReadyOutput(readyJob, "Runpod ready response did not include a job id.");
    }

    while (!controller.signal.aborted) {
      const statusPayload = await requestRunpodJson(
        fetchImpl,
        `${apiBaseUrl}/${encodeURIComponent(endpointId)}/status/${encodeURIComponent(readyJobId)}`,
        {
          apiKey,
          method: "GET",
          signal: controller.signal,
        },
      );
      const status = normalizeRunpodJobStatus(statusPayload.status);

      if (status === "failed") {
        const output = statusPayload.output && typeof statusPayload.output === "object" ? statusPayload.output : {};
        throw new Error(asString(statusPayload.error || output.error, "Runpod model ready check failed."));
      }

      if (status === "ready") {
        const output = statusPayload.output && typeof statusPayload.output === "object" ? statusPayload.output : statusPayload;

        return normalizeReadyOutput(output, "Runpod ready job completed without a ready worker output.");
      }

      await delay(2_000, controller.signal);
    }

    throw new Error("Timed out waiting for the Runpod model to become ready.");
  } catch (error) {
    if (signal?.aborted) {
      throw new Error("Runpod start was cancelled.");
    }

    if (error?.name === "AbortError") {
      throw new Error("Timed out waiting for the Runpod model to become ready.");
    }

    throw error;
  } finally {
    signal?.removeEventListener("abort", abortReady);
    clearTimeout(timeout);
  }
}

async function requestRunpodJson(fetchImpl, url, { apiKey, body, method, signal }) {
  const init = {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    signal,
  };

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

function normalizeReadyOutput(output, fallbackError) {
  const status = asString(output.status, "ready").trim().toLowerCase();

  if (["failed", "error"].includes(status) || output.ok === false) {
    throw new Error(asString(output.error, "Runpod model ready check failed."));
  }

  if (output.modelReady !== true && output.ok !== true && status !== "ready") {
    throw new Error(fallbackError);
  }

  return output;
}

function normalizeRunpodJobStatus(status) {
  const normalized = asString(status, "queued").trim().toUpperCase();

  if (["COMPLETED", "COMPLETED_SYNC", "SUCCESS", "SUCCEEDED"].includes(normalized)) {
    return "ready";
  }

  if (["FAILED", "CANCELLED", "CANCELED", "TIMED_OUT"].includes(normalized)) {
    return "failed";
  }

  return "pending";
}

function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }

    const timeout = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    const abort = () => {
      clearTimeout(timeout);
      reject(createAbortError());
    };

    signal?.addEventListener("abort", abort, { once: true });
  });
}

function createAbortError() {
  const error = new Error("Operation aborted.");

  error.name = "AbortError";
  return error;
}

function buildRuntimeEnv(env, envFile, overrides) {
  return {
    ...env,
    ...readEnvFile(envFile),
    ...overrides,
    PYTHONUNBUFFERED: "1",
  };
}

function assertRuntimeConfig(runtimeEnv, workerDir) {
  if (!workerDir) {
    throw new Error("PORTAL_FLASH_WORKER_DIR is required before runtime controls can deploy the paid worker.");
  }

  if (!runtimeEnv.RUNPOD_FLASH_API_KEY && !runtimeEnv.RUNPOD_API_KEY) {
    throw new Error("RUNPOD_API_KEY is required before runtime controls can deploy the paid worker.");
  }
}

function readEnvFile(filePath) {
  if (!filePath) {
    return {};
  }

  const source = fs.readFileSync(filePath, "utf8");
  const parsed = {};

  for (const rawLine of source.split(/\r?\n/)) {
    const line = rawLine.trim();

    if (!line || line.startsWith("#")) {
      continue;
    }

    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/);

    if (!match) {
      continue;
    }

    parsed[match[1]] = unquoteEnvValue(match[2].trim());
  }

  return parsed;
}

function unquoteEnvValue(value) {
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
    return value.slice(1, -1);
  }

  return value;
}

function inferMode(env) {
  const requestedMode = normalizeMode(env.PORTAL_BUILDER_MODE || env.PORTAL_BUILDER_ADAPTER_MODE);

  if (requestedMode) {
    return requestedMode;
  }

  if (env.PORTAL_FLASH_DEV_BASE_URL || env.FLASH_DEV_BASE_URL) {
    return "flash-dev";
  }

  if (env.RUNPOD_FLASH_ENDPOINT_ID || env.RUNPOD_ENDPOINT_ID || env.RUNPOD_FLASH_API_KEY || env.RUNPOD_API_KEY) {
    return "runpod-queue";
  }

  return "mock";
}

function buildDisabledDetail(mode, workerDir) {
  if (mode !== "runpod-queue") {
    return "Runtime controls are only available for the paid Runpod queue path.";
  }

  if (!workerDir) {
    return "Set PORTAL_FLASH_WORKER_DIR and PORTAL_RUNTIME_ENABLE_CLI=1 to enable GPU controls.";
  }

  return "Set PORTAL_RUNTIME_ENABLE_CLI=1 to enable GPU controls.";
}

function defaultRunCommand({ command, args = [], cwd, env, signal, timeoutMs }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Command was cancelled before it started."));
      return;
    }

    const child = spawn(command, args, {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (error, result) => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timeout);
      signal?.removeEventListener("abort", abortCommand);

      if (error) {
        reject(error);
        return;
      }

      resolve(result);
    };
    const abortCommand = () => {
      child.kill("SIGTERM");
      finish(new Error("Command was cancelled."), null);
    };
    const timeout = setTimeout(() => {
      child.kill("SIGTERM");
      finish(new Error(`${command} ${args.join(" ")} timed out.`), null);
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      stdout += String(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderr += String(chunk);
    });
    child.on("error", (error) => {
      finish(error, null);
    });
    child.on("close", (code) => {
      if (code === 0) {
        finish(null, { stdout, stderr });
        return;
      }

      finish(new Error(`${command} ${args.join(" ")} failed with exit code ${code}.\n${summarizeCommandOutput(stdout, stderr)}`), null);
    });
    signal?.addEventListener("abort", abortCommand, { once: true });
  });
}

function summarizeCommandOutput(stdout, stderr) {
  const output = `${stdout}\n${stderr}`
    .split(/\r?\n/)
    .filter(Boolean)
    .slice(-12)
    .join("\n")
    .replace(/Bearer\s+[A-Za-z0-9._-]+/g, "Bearer [redacted]")
    .replace(/(RUNPOD(?:_FLASH)?_API_KEY=)[^\s]+/g, "$1[redacted]");

  return output || "No command output.";
}

function asyncRoute(handler) {
  return (request, response, next) => {
    Promise.resolve(handler(request, response, next)).catch(next);
  };
}

function normalizeMode(mode) {
  const normalized = asString(mode, "").trim().toLowerCase();
  return normalized === "runpod" || normalized === "runpod-queue" || normalized === "flash-dev" || normalized === "mock" ? normalized : "";
}

function isAbortError(error) {
  return error instanceof Error && /cancelled|canceled|aborted/i.test(error.message);
}

function trimTrailingSlash(value) {
  return asString(value, "").replace(/\/+$/, "");
}

function readPositiveNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : fallback;
}

function toIso(value) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function asString(value, fallback) {
  return typeof value === "string" ? value : fallback;
}

function asNonEmptyString(value, fallback) {
  const text = asString(value, "").trim();
  return text || fallback;
}

function asNumber(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function cleanObject(value) {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== ""));
}
