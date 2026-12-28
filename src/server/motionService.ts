/** Persistent motion-bricks.cpp worker process shared by all requests (one inference at a time). */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir, cpus } from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import type { MotionClip } from "@/lib/motion";
import { workerLine, type MotionRequest } from "@/lib/motionProtocol";

export function runtimeDir(): string | null {
  const candidates = [process.env.MOTIONBRICKS_DIR, path.join(/* turbopackIgnore: true */ process.cwd(), ".motionbricks"), path.join(homedir(), ".motionbricks")];
  return candidates.find((d): d is string => !!d && existsSync(path.join(/* turbopackIgnore: true */ d, "bin", "mb_worker")) && existsSync(path.join(/* turbopackIgnore: true */ d, "models", "pose.gguf"))) ?? null;
}

interface Service {
  child: ChildProcessWithoutNullStreams | null;
  pending: Map<string, { resolve: (c: MotionClip) => void; reject: (e: Error) => void; timer: NodeJS.Timeout }>;
  counter: number;
  queued: number;
}

const store = globalThis as typeof globalThis & { __motionService?: Service };
const service: Service = (store.__motionService ??= { child: null, pending: new Map(), counter: 0, queued: 0 });

function fail(error: Error) {
  for (const p of service.pending.values()) {
    clearTimeout(p.timer);
    p.reject(error);
  }
  service.pending.clear();
  service.queued = 0;
  service.child = null;
}

function start(dir: string) {
  const bin = path.join(/* turbopackIgnore: true */ dir, "bin", "mb_worker");
  const child = spawn(bin, [path.join(/* turbopackIgnore: true */ dir, "models"), path.join(/* turbopackIgnore: true */ dir, "styles"), String(Math.max(2, Math.min(8, Math.floor(cpus().length / 2))))], {
    stdio: ["pipe", "pipe", "pipe"],
  });
  createInterface({ input: child.stdout }).on("line", (line) => {
    try {
      const data = JSON.parse(line) as MotionClip & { id: string; error?: string };
      const waiter = service.pending.get(data.id);
      if (!waiter) return;
      service.pending.delete(data.id);
      service.queued--;
      clearTimeout(waiter.timer);
      if (data.error) waiter.reject(new Error(data.error));
      else waiter.resolve(data);
    } catch {
      // Ignore non-JSON diagnostic output.
    }
  });
  child.stderr.on("data", (d) => console.error(`[motion-bricks] ${d}`.trim()));
  child.stdin.on("error", () => {});
  child.on("error", (e) => fail(e));
  child.on("exit", (code) => fail(new Error(`worker encerrado (${code})`)));
  service.child = child;
  return child;
}

export function infer(request: MotionRequest): Promise<MotionClip> {
  const dir = runtimeDir();
  if (!dir) return Promise.reject(new Error("runtime motion-bricks.cpp não instalado"));
  if (service.queued >= 8) return Promise.reject(new Error("fila de inferência cheia"));
  const child = service.child ?? start(dir);
  const id = `r${++service.counter}`;
  service.queued++;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      child.kill();
      fail(new Error("tempo de inferência esgotado"));
    }, 45_000);
    service.pending.set(id, { resolve, reject, timer });
    child.stdin.write(workerLine(id, request));
  });
}
