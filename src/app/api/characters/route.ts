import { desc } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { characters } from "@/db/schema";
import { readCharacterBody } from "@/server/characterBody";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const rows = await db.select().from(characters).orderBy(desc(characters.updatedAt)).limit(60);
    return NextResponse.json(rows);
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Banco de dados indisponível" }, { status: 500 });
  }
}

export async function POST(request: Request) {
  const body = await readCharacterBody(request);
  if (!body) return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  try {
    const [row] = await db.insert(characters).values(body).returning();
    return NextResponse.json(row, { status: 201 });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ error: "Não foi possível salvar" }, { status: 500 });
  }
}
