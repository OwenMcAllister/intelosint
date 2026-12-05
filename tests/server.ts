import { testOrigin, testPort } from "./ports";
import { spawn } from "node:child_process";
import { setTimeout } from "node:timers/promises";
export default async function setup() {
  const child = spawn(
    process.execPath,
    [
      "node_modules/next/dist/bin/next",
      "dev",
      "--hostname",
      "127.0.0.1",
      "--port",
      String(testPort),
    ],
    {
      stdio: "inherit",
      detached: true,
      env: { ...process.env, NODE_ENV: "development" },
    },
  );
  const stop = () => {
    if (child.pid && child.exitCode === null)
      process.kill(-child.pid, "SIGTERM");
  };
  for (let attempt = 0; attempt < 120; attempt++) {
    if (child.exitCode !== null) throw new Error("Integration server exited.");
    const health = await fetch(testOrigin + "/api/me").catch(
      () => null,
    );
    if (health?.status === 401) return stop;
    await setTimeout(500);
  }
  stop();
  throw new Error("Integration server did not become ready.");
}
