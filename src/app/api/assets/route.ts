import { readFile } from "node:fs/promises";
import path from "node:path";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** Asset library index (items, eye colours, skins). */
export async function GET() {
  try {
    const catalog = await readFile(path.join(process.cwd(), "public", "assets", "catalog.json"), "utf8");
    return new NextResponse(catalog, { headers: { "Content-Type": "application/json" } });
  } catch {
    return NextResponse.json({ error: "Catálogo não gerado. Execute scripts/build_assets.py." }, { status: 500 });
  }
}
