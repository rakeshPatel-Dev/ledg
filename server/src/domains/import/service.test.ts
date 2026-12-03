import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { count, eq } from "drizzle-orm";

import { closeDatabase, db } from "../../db/client.js";
import { spaces, transactions, users } from "../../db/schema.js";
import { resetDatabase } from "../../test/db.js";
import * as spaceRepository from "../spaces/repository.js";
import { importTransactions } from "./service.js";

function row(overrides: Record<string, unknown> = {}) {
  return {
    category: "Food",
    type: "expense",
    amount: 250,
    note: "Lunch",
    date: "2026-11-02T06:00:00.000Z",
    paymentMethod: "cash",
    ...overrides,
  };
}

async function countTransactions(spaceId: string): Promise<number> {
  const [result] = await db
    .select({ value: count() })
    .from(transactions)
    .where(eq(transactions.spaceId, spaceId));
  return result?.value ?? 0;
}

describe("importTransactions", () => {
  let userId: string;
  let spaceId: string;

  beforeAll(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await resetDatabase();
    await closeDatabase();
  });

  beforeEach(async () => {
    await resetDatabase();

    userId = randomUUID();
    await db.insert(users).values({
      id: userId,
      email: "import@example.com",
      name: "Import User",
      fullName: "Import User",
    });

    const space = await spaceRepository.createSpace(
      {
        userId,
        email: "import@example.com",
        name: "Import User",
        username: null,
      },
      { name: "Personal", type: "personal" }
    );
    spaceId = space.id;
  });

  it("imports rows into the target space and stamps createdBy", async () => {
    const result = await importTransactions(userId, {
      targetSpaceId: spaceId,
      createSpaces: false,
      skipDuplicates: true,
      transactions: [
        row(),
        row({
          category: "Salary",
          type: "income",
          amount: 5000,
          note: "",
          date: "2026-11-01T06:00:00.000Z",
        }),
      ],
    });

    expect(result.imported).toBe(2);
    expect(result.skipped).toBe(0);
    expect(result.failed).toBe(0);
    expect(result.errors).toEqual([]);
    expect(await countTransactions(spaceId)).toBe(2);

    const [saved] = await db
      .select()
      .from(transactions)
      .where(eq(transactions.category, "Food"))
      .limit(1);
    expect(saved?.createdByEmail).toBe("import@example.com");
    expect(saved?.source).toBe("manual");
  });

  it("skips rows that match an existing transaction", async () => {
    const input = {
      targetSpaceId: spaceId,
      createSpaces: false,
      skipDuplicates: true,
      transactions: [row()],
    };

    expect((await importTransactions(userId, input)).imported).toBe(1);

    const second = await importTransactions(userId, input);
    expect(second.imported).toBe(0);
    expect(second.skipped).toBe(1);
    expect(second.failed).toBe(0);
  });

  it("imports duplicates when skipDuplicates is off", async () => {
    const input = {
      targetSpaceId: spaceId,
      createSpaces: false,
      skipDuplicates: false,
      transactions: [row()],
    };

    await importTransactions(userId, input);
    const second = await importTransactions(userId, input);

    expect(second.imported).toBe(1);
    expect(second.skipped).toBe(0);
    expect(await countTransactions(spaceId)).toBe(2);
  });

  it("creates a missing space named in the file", async () => {
    const result = await importTransactions(userId, {
      createSpaces: true,
      skipDuplicates: false,
      transactions: [row({ spaceName: "Trip", category: "Travel", note: "Taxi" })],
    });

    expect(result.imported).toBe(1);
    expect(result.spacesCreated).toBe(1);

    const [space] = await db
      .select()
      .from(spaces)
      .where(eq(spaces.name, "Trip"))
      .limit(1);
    expect(space).toBeDefined();
    expect(await countTransactions(space.id)).toBe(1);
  });

  it("falls back to spaceName when a backup's spaceId is stale", async () => {
    const staleId = randomUUID();

    const result = await importTransactions(userId, {
      createSpaces: false,
      skipDuplicates: false,
      transactions: [row({ spaceId: staleId, spaceName: "Personal" })],
    });

    expect(result.imported).toBe(1);
    expect(await countTransactions(spaceId)).toBe(1);
  });

  it("rejects bad rows individually without failing the file", async () => {
    const result = await importTransactions(userId, {
      targetSpaceId: spaceId,
      createSpaces: false,
      skipDuplicates: false,
      transactions: [row(), row({ type: "not-a-type" }), row({ amount: -5 })],
    });

    expect(result.imported).toBe(1);
    expect(result.failed).toBe(2);
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0].index).toBe(1);
  });
});
