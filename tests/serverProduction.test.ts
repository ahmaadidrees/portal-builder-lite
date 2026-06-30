import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import net from "node:net";
import test from "node:test";

test("production server starts and serves API health", async () => {
  const port = await getOpenPort();
  const server = spawn(process.execPath, ["server/server.mjs"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
    },
  });
  const closePromise = once(server, "close").catch(() => undefined);
  let output = "";

  server.stdout.on("data", (chunk) => {
    output += String(chunk);
  });
  server.stderr.on("data", (chunk) => {
    output += String(chunk);
  });

  try {
    const response = await waitForHealth(port, server, () => output);
    const legacyPanoramaResponse = await fetch(`http://127.0.0.1:${port}/api/panorama`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ prompt: "legacy route" }),
    });

    assert.deepEqual(response, { ok: true });
    assert.equal(legacyPanoramaResponse.status, 404);
  } finally {
    if (server.exitCode === null && !server.killed) {
      server.kill();
    }
    await closePromise;
  }
});

async function getOpenPort() {
  const server = net.createServer();

  server.listen(0, "127.0.0.1");
  await once(server, "listening");

  const address = server.address();

  assert.notEqual(address, null);
  assert.notEqual(typeof address, "string");

  const port = address.port;

  server.close();
  await once(server, "close");

  return port;
}

async function waitForHealth(
  port: number,
  server: ChildProcessWithoutNullStreams,
  getOutput: () => string,
) {
  const deadline = Date.now() + 5_000;

  while (Date.now() < deadline) {
    if (server.exitCode !== null) {
      throw new Error(`Server exited before health check passed:\n${getOutput()}`);
    }

    try {
      const response = await fetch(`http://127.0.0.1:${port}/api/health`);

      if (response.ok) {
        return response.json();
      }
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  throw new Error(`Timed out waiting for production health check:\n${getOutput()}`);
}
