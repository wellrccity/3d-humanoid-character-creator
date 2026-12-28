/** Validation and wire format shared by the motion API and the C++ worker (native/mb_worker.cpp). */
export const MB_STYLES = [
  "idle", "walk", "slow_walk", "stealth_walk", "injured_walk", "walk_zombie", "walk_happy_dance",
  "walk_boxing", "walk_scared", "walk_gun", "walk_stealth", "walk_left", "walk_right", "hand_crawling", "elbow_crawling",
] as const;

export interface MotionRequest {
  style: (typeof MB_STYLES)[number];
  speed: number; // m/s, -1 = style default
  frames: number;
  seed: number;
}

export function parseMotionRequest(input: unknown): MotionRequest | null {
  if (typeof input !== "object" || input === null) return null;
  const { style, speed = -1, frames = 180, seed = 1 } = input as Record<string, unknown>;
  if (!MB_STYLES.includes(style as MotionRequest["style"])) return null;
  if (![speed, frames, seed].every((v) => typeof v === "number" && Number.isFinite(v))) return null;
  return {
    style: style as MotionRequest["style"],
    speed: (speed as number) < 0 ? -1 : Math.min(4, speed as number),
    frames: Math.min(240, Math.max(60, Math.round(frames as number))),
    seed: Math.abs(Math.round(seed as number)) % 1_000_000,
  };
}

/** `<id> <style> <speed> <mx> <mz> <frames> <seed>` */
export function workerLine(id: string, r: MotionRequest): string {
  const moving = r.style === "idle" ? 0 : 1;
  return `${id} ${r.style} ${r.style === "idle" ? 0 : r.speed} 0 ${moving} ${r.frames} ${r.seed}\n`;
}
