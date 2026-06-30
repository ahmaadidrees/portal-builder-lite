import assert from "node:assert/strict";
import test from "node:test";
import {
  createPortalRuntimeController,
  parseRunpodEndpointId,
} from "../server/portal-runtime-control.mjs";

test("parses endpoint id from Flash deploy output", () => {
  const endpointId = parseRunpodEndpointId("API endpoint: https://api.runpod.ai/v2/abc123def456/runsync");

  assert.equal(endpointId, "abc123def456");
});

test("runtime controller deploys an endpoint, loads the model, and exposes warm status", async () => {
  const commands: Array<{ command: string; args: string[]; cwd: string | undefined; env: Record<string, string> }> = [];
  const readyCalls: Array<{ url: string; init: RequestInit; body: any }> = [];
  const adapter = createFakeAdapter();
  const controller = createPortalRuntimeController({
    adapter,
    env: {
      PORTAL_BUILDER_MODE: "runpod-queue",
      PORTAL_RUNTIME_ENABLE_CLI: "1",
      PORTAL_FLASH_WORKER_DIR: "/tmp/portal-worker",
      PORTAL_FLASH_APP_NAME: "portal_builder_lite_worker",
      PORTAL_FLASH_ENDPOINT_NAME: "portal-builder-lite-pano-worker",
      RUNPOD_API_KEY: "secret-token",
    },
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      readyCalls.push({ url: String(url), init: init ?? {}, body });

      if (String(url).endsWith("/endpoint123/run")) {
        return jsonResponse({ id: "ready-job-1", status: "IN_QUEUE" });
      }

      return jsonResponse({
        id: "ready-job-1",
        status: "COMPLETED",
        output: {
          status: "ready",
          modelReady: true,
          model: {
            modelId: "stabilityai/stable-diffusion-xl-base-1.0",
            loraId: "artificialguybr/360Redmond",
          },
          workerId: "worker-a",
          timings: {
            modelLoadSeconds: 1.4,
          },
        },
      });
    }) as typeof fetch,
    runCommand: async ({ command, args, cwd, env }) => {
      commands.push({ command, args, cwd, env: env as Record<string, string> });

      return {
        stdout: "deployed at https://api.runpod.ai/v2/endpoint123/runsync",
        stderr: "",
      };
    },
  });

  const starting = await controller.start();

  assert.equal(starting.state, "deploying");
  assert.equal(starting.billingActive, true);

  await waitFor(() => controller.status().state === "warm");

  const warm = controller.status();

  assert.equal(warm.state, "warm");
  assert.equal(warm.billingActive, true);
  assert.equal(warm.endpointId, "endpoint123");
  assert.equal(warm.lastReady?.modelLoadSeconds, 1.4);
  assert.equal(adapter.apiKey, "secret-token");
  assert.equal(commands[0]?.command, "uv");
  assert.deepEqual(commands[0]?.args.slice(0, 5), ["run", "--extra", "flash", "flash", "deploy"]);
  assert.equal(commands[0]?.cwd, "/tmp/portal-worker");
  assert.equal(commands[0]?.env.PORTAL_FLASH_MODEL_ID, "stabilityai/stable-diffusion-xl-base-1.0");
  assert.equal(commands[0]?.env.PORTAL_FLASH_MODEL_LABEL, "SDXL Lightning 360");
  assert.equal(commands[0]?.env.PORTAL_FLASH_LORA_ID, "artificialguybr/360Redmond");
  assert.equal(commands[0]?.env.PORTAL_FLASH_LORA_WEIGHT, "View360.safetensors");
  assert.equal(commands[0]?.env.PORTAL_FLASH_LIGHTNING_MODEL_ID, "ByteDance/SDXL-Lightning");
  assert.equal(commands[0]?.env.PORTAL_FLASH_LIGHTNING_WEIGHT, "sdxl_lightning_4step_unet.safetensors");
  assert.equal(commands[0]?.env.PORTAL_FLASH_GPU_GROUP, "AMPERE_24");
  assert.equal(commands[0]?.env.PORTAL_FLASH_CREATE_VOLUME, "0");
  assert.equal(commands[0]?.env.PORTAL_FLASH_VOLUME_NAME, "");
  assert.equal(commands[0]?.env.PORTAL_FLASH_CACHE_ROOT, "");
  assert.equal(commands[0]?.env.PORTAL_FLASH_QWEN_RUNTIME_MODE, "");
  assert.equal(readyCalls[0]?.url, "https://api.runpod.ai/v2/endpoint123/run");
  assert.equal(readyCalls[0]?.body.input.method, "ready");
  assert.equal(readyCalls[1]?.url, "https://api.runpod.ai/v2/endpoint123/status/ready-job-1");
});

test("runtime controller does not mark warm while ready job remains queued", async () => {
  const adapter = createFakeAdapter();
  const controller = createPortalRuntimeController({
    adapter,
    env: {
      PORTAL_BUILDER_MODE: "runpod-queue",
      PORTAL_RUNTIME_ENABLE_CLI: "1",
      PORTAL_FLASH_WORKER_DIR: "/tmp/portal-worker",
      PORTAL_RUNTIME_READY_TIMEOUT_MS: "40",
      RUNPOD_API_KEY: "secret-token",
    },
    fetch: (async (url: string | URL | Request) => {
      if (String(url).endsWith("/endpoint123/run")) {
        return jsonResponse({ id: "ready-job-1", status: "IN_QUEUE" });
      }

      return jsonResponse({ id: "ready-job-1", status: "IN_QUEUE" });
    }) as typeof fetch,
    runCommand: async () => ({
      stdout: "deployed at https://api.runpod.ai/v2/endpoint123/runsync",
      stderr: "",
    }),
  });

  await controller.start();
  await waitFor(() => controller.status().state === "error");

  const status = controller.status();

  assert.equal(status.state, "error");
  assert.match(status.detail || "", /timed out/i);
});

test("runtime controller stops endpoint and clears billing status", async () => {
  const commands: string[] = [];
  const adapter = createFakeAdapter("endpoint123");
  const controller = createPortalRuntimeController({
    adapter,
    env: {
      PORTAL_BUILDER_MODE: "runpod-queue",
      PORTAL_RUNTIME_ENABLE_CLI: "1",
      PORTAL_FLASH_WORKER_DIR: "/tmp/portal-worker",
      PORTAL_FLASH_ENDPOINT_NAME: "portal-builder-lite-pano-worker",
      RUNPOD_API_KEY: "secret-token",
    },
    runCommand: async ({ args }) => {
      commands.push(args.join(" "));

      return {
        stdout: "no endpoints found",
        stderr: "",
      };
    },
  });

  const stopping = await controller.stop();

  assert.equal(stopping.state, "stopping");
  assert.equal(stopping.billingActive, true);

  await waitFor(() => controller.status().state === "off");

  const off = controller.status();

  assert.equal(off.state, "off");
  assert.equal(off.billingActive, false);
  assert.equal(off.endpointId, "");
  assert.match(commands[0], /undeploy portal-builder-lite-pano-worker --force/);
  assert.match(commands[1], /undeploy list/);
});

test("runtime controller can cancel an in-progress deploy before stopping", async () => {
  const commands: string[] = [];
  const adapter = createFakeAdapter();
  const controller = createPortalRuntimeController({
    adapter,
    env: {
      PORTAL_BUILDER_MODE: "runpod-queue",
      PORTAL_RUNTIME_ENABLE_CLI: "1",
      PORTAL_FLASH_WORKER_DIR: "/tmp/portal-worker",
      PORTAL_FLASH_ENDPOINT_NAME: "portal-builder-lite-pano-worker",
      RUNPOD_API_KEY: "secret-token",
    },
    runCommand: async ({ args, signal }) => {
      commands.push(args.join(" "));

      if (args.includes("deploy")) {
        return new Promise((_resolve, reject) => {
          signal?.addEventListener("abort", () => reject(new Error("Command was cancelled.")), { once: true });
        });
      }

      return {
        stdout: "no endpoints found",
        stderr: "",
      };
    },
  });

  await controller.start();
  const stopping = await controller.stop();

  assert.equal(stopping.state, "stopping");

  await waitFor(() => controller.status().state === "off");

  const off = controller.status();

  assert.equal(off.state, "off");
  assert.equal(off.billingActive, false);
  assert.equal(off.endpointId, "");
  assert.match(commands[0], /deploy --app/);
  assert.match(commands[1], /undeploy portal-builder-lite-pano-worker --force/);
});

function createFakeAdapter(initialEndpointId = "") {
  return {
    apiKey: "",
    endpointId: initialEndpointId,
    getEndpointId() {
      return this.endpointId;
    },
    setEndpointId(nextEndpointId: string) {
      this.endpointId = nextEndpointId;
    },
    setApiKey(nextApiKey: string) {
      this.apiKey = nextApiKey;
    },
  };
}

async function waitFor(predicate: () => boolean) {
  const deadline = Date.now() + 1_000;

  while (Date.now() < deadline) {
    if (predicate()) {
      return;
    }

    await new Promise((resolve) => setTimeout(resolve, 10));
  }

  throw new Error("Timed out waiting for condition.");
}

function jsonResponse(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { "content-type": "application/json" },
  });
}
