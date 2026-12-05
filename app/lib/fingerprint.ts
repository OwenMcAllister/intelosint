export function normalizeFingerprint(value: string) {
  return value.replace(/\s/g, "").replace(/^0x/i, "").toUpperCase();
}
