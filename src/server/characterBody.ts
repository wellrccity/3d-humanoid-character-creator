import { sanitizeCharacter } from "@/lib/character";

/** Validate the JSON body of character create / update requests. */
export async function readCharacterBody(request: Request) {
  const body = (await request.json().catch(() => null)) as { config?: unknown; thumbnail?: unknown } | null;
  if (!body || typeof body.config !== "object" || body.config === null) return null;
  const config = sanitizeCharacter(body.config);
  const thumbnail = typeof body.thumbnail === "string" && body.thumbnail.startsWith("data:image/jpeg;base64,") && body.thumbnail.length < 200_000 ? body.thumbnail : null;
  return { name: config.name.trim() || "Sem nome", config, thumbnail };
}
