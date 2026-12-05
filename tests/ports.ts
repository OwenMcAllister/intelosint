function port(name: string, fallback: number): number {
  const value = process.env[name] ?? String(fallback);
  if (!/^\d+$/.test(value) || Number(value) < 1 || Number(value) > 65535)
    throw new Error(`${name} must be a port between 1 and 65535.`);
  return Number(value);
}

export const testPort = port("TEST_PORT", 3131);
export const e2ePort = port("E2E_PORT", 3132);
export const testOrigin = `http://127.0.0.1:${testPort}`;
export const e2eOrigin = `http://127.0.0.1:${e2ePort}`;
