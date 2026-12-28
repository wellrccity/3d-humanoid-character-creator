import { NextResponse } from "next/server";
import { parseMotionRequest } from "@/lib/motionProtocol";
import { infer, runtimeDir } from "@/server/motionService";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export function GET() {
  return NextResponse.json({ live: runtimeDir() !== null, engine: "motion-bricks.cpp", model: "MotionBricks G1 (34 juntas, 30 FPS)" });
}

export async function POST(request: Request) {
  const parsed = parseMotionRequest(await request.json().catch(() => null));
  if (!parsed) return NextResponse.json({ error: "Parâmetros de movimento inválidos" }, { status: 400 });
  const started = Date.now();
  try {
    const clip = await infer(parsed);
    return NextResponse.json({ ...clip, ms: Date.now() - started });
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 503 });
  }
}
