import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";

import { ConflictError } from "../../common/errors/index.js";
import { closeDatabase, db } from "../../db/client.js";
import { spaceMembers, spaces, users } from "../../db/schema.js";
import { resetDatabase } from "../../test/db.js";
import { prepareUserDeletion, recomputeSharedSpaces } from "./repository.js";

const ownerId = randomUUID();
const memberId = randomUUID();
const spaceId = randomUUID();

beforeAll(async () => {
  await resetDatabase();
});

afterAll(async () => {
  await resetDatabase();
  await closeDatabase();
});

beforeEach(async () => {
  await resetDatabase();

  await db.insert(users).values([
    { id: ownerId, email: "owner@example.com", name: "Owner" },
    { id: memberId, email: "member@example.com", name: "Member" },
  ]);

  await db.insert(spaces).values({
    id: spaceId,
    ownerId,
    name: "Flat",
    type: "family",
    isShared: true,
  });

  await db.insert(spaceMembers).values([
    {
      spaceId,
      userId: ownerId,
      email: "owner@example.com",
      name: "Owner",
      role: "owner",
    },
    {
      spaceId,
      userId: memberId,
      email: "member@example.com",
      name: "Member",
      role: "member",
    },
  ]);
});

describe("prepareUserDeletion", () => {
  it("returns the shared spaces a member will leave", async () => {
    await expect(prepareUserDeletion(memberId)).resolves.toEqual([spaceId]);
  });

  it("refuses to delete the owner of a shared space", async () => {
    await expect(prepareUserDeletion(ownerId)).rejects.toBeInstanceOf(ConflictError);
  });

  it("refuses to delete the owner even when is_shared is stale", async () => {
    await db.update(spaces).set({ isShared: false }).where(eq(spaces.id, spaceId));

    await expect(prepareUserDeletion(ownerId)).rejects.toBeInstanceOf(ConflictError);
  });

  it("allows deleting the owner of a personal space", async () => {
    await db
      .delete(spaceMembers)
      .where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, memberId)));
    await db.update(spaces).set({ isShared: false }).where(eq(spaces.id, spaceId));

    await expect(prepareUserDeletion(ownerId)).resolves.toEqual([]);
  });
});

describe("recomputeSharedSpaces", () => {
  it("clears is_shared when the last member leaves", async () => {
    await db
      .delete(spaceMembers)
      .where(and(eq(spaceMembers.spaceId, spaceId), eq(spaceMembers.userId, memberId)));

    await recomputeSharedSpaces([spaceId]);

    const [space] = await db
      .select({ isShared: spaces.isShared })
      .from(spaces)
      .where(eq(spaces.id, spaceId))
      .limit(1);

    expect(space.isShared).toBe(false);
  });

  it("keeps is_shared while another member remains", async () => {
    await recomputeSharedSpaces([spaceId]);

    const [space] = await db
      .select({ isShared: spaces.isShared })
      .from(spaces)
      .where(eq(spaces.id, spaceId))
      .limit(1);

    expect(space.isShared).toBe(true);
  });
});
