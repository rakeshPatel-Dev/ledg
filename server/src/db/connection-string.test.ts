import { describe, expect, it } from "vitest";

import { resolveDatabaseUrl } from "./connection-string.js";

describe("resolveDatabaseUrl", () => {
  it("rewrites the IPv6-only Supabase direct host to the transaction pooler", () => {
    expect(
      resolveDatabaseUrl(
        "postgresql://postgres:s3cret@db.abcdefghijklmnopqrst.supabase.co:5432/postgres"
      )
    ).toBe(
      "postgresql://postgres.abcdefghijklmnopqrst:s3cret@aws-0-ap-south-1.pooler.supabase.com:6543/postgres"
    );
  });

  it("leaves local and already-pooled URLs untouched", () => {
    const local = "postgresql://postgres:postgres@127.0.0.1:5432/ledg";
    const pooler =
      "postgresql://postgres.abcdefghijklmnopqrst:s3cret@aws-0-ap-south-1.pooler.supabase.com:6543/postgres";
    expect(resolveDatabaseUrl(local)).toBe(local);
    expect(resolveDatabaseUrl(pooler)).toBe(pooler);
  });
});
