import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";

import { closeDatabase, db } from "../../db/client.js";
import { spaceMembers, spaces, users } from "../../db/schema.js";
import { resetDatabase } from "../../test/db.js";
import { ensureUserBootstrap } from "./bootstrap.js";

const userId = randomUUID();

beforeAll(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await resetDatabase();
  await closeDatabase();
});

beforeEach(async () => {
  await resetDatabase();
  await db.insert(users).values({
    id: userId,
    email: "bootstrap@example.com",
    name: "Bootstrap User",
  });
});

describe("ensureUserBootstrap", () => {
  it("allocates the preferred username and creates the default space", async () => {
    const user = await ensureUserBootstrap({
      id: userId,
      email: "bootstrap@example.com",
      name: "Bootstrap User",
      username: "bootstrap_user",
    });

    expect(user).toMatchObject({
      id: userId,
      userId,
      username: "bootstrap_user",
      email: "bootstrap@example.com",
    });

    const [space] = await db.select().from(spaces).where(eq(spaces.ownerId, userId));
    expect(space).toMatchObject({ name: "Personal", type: "personal" });

    const [member] = await db
      .select()
      .from(spaceMembers)
      .where(eq(spaceMembers.userId, userId));
    expect(member).toMatchObject({ spaceId: space.id, role: "owner" });
  });

  it("falls back to a generated username when the preferred one is taken", async () => {
    await db.insert(users).values({
      id: randomUUID(),
      email: "taken@example.com",
      name: "Taken",
      username: "taken_name",
    });

    const user = await ensureUserBootstrap({
      id: userId,
      email: "bootstrap@example.com",
      name: "Bootstrap User",
      username: "taken_name",
    });

    expect(user.username).not.toBe("taken_name");
    expect(user.username).toMatch(/^[a-z0-9_]{3,30}$/);
  });

  it("does not recreate the default space after the user deletes it", async () => {
    await ensureUserBootstrap({
      id: userId,
      email: "bootstrap@example.com",
      name: "Bootstrap User",
      username: "bootstrap_user",
    });

    await db.delete(spaces).where(eq(spaces.ownerId, userId));

    await ensureUserBootstrap({
      id: userId,
      email: "bootstrap@example.com",
      name: "Bootstrap User",
      username: "bootstrap_user",
    });

    const rows = await db.select().from(spaces).where(eq(spaces.ownerId, userId));
    expect(rows).toHaveLength(0);
  });
});
