export function nowIsoUtc(): string {
  return new Date().toISOString();
}

export function nowUnixSeconds(): number {
  return Math.floor(Date.now() / 1000);
}
