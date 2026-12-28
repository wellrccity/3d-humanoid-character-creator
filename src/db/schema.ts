import { jsonb, pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import type { CharacterConfig } from "@/lib/character";

export const characters = pgTable("characters", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  config: jsonb("config").$type<CharacterConfig>().notNull(),
  thumbnail: text("thumbnail"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
