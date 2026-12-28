import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { characters } from "@/db/schema";
import { readCharacterBody } from "@/server/characterBody";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

async function parseId(context: Context) {
  const id = Number((await context.params).id);
  return Number.isInteger(id) && id > 0 && id < 2 ** 31 ? id : null;
}

const notFound = () => NextResponse.json({ error: "Personagem não encontrado" }, { status: 404 });

export async function GET(_: Request, context: Context) {
  const id = await parseId(context);
  if (!id) return notFound();
  const [row] = await db.select().from(characters).where(eq(characters.id, id));
  return row ? NextResponse.json(row) : notFound();
}

export async function PUT(request: Request, context: Context) {
  const id = await parseId(context);
  if (!id) return notFound();
  const body = await readCharacterBody(request);
  if (!body) return NextResponse.json({ error: "Dados inválidos" }, { status: 400 });
  const [row] = await db.update(characters).set({ ...body, updatedAt: new Date() }).where(eq(characters.id, id)).returning();
  return row ? NextResponse.json(row) : notFound();
}

export async function DELETE(_: Request, context: Context) {
  const id = await parseId(context);
  if (!id) return notFound();
  const [row] = await db.delete(characters).where(eq(characters.id, id)).returning({ id: characters.id });
  return row ? NextResponse.json(row) : notFound();
}
