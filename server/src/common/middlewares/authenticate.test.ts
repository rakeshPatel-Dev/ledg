import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { NextFunction, Response } from "express";
import { SignJWT } from "jose";

import { UnauthorizedError } from "../errors/index.js";
import { closeDatabase, db } from "../../db/client.js";
import { users } from "../../db/schema.js";
import { resetDatabase } from "../../test/db.js";
import type { AuthRequest } from "./authenticate.js";

const SUPABASE_URL = "https://test-project.supabase.co";

// The mock factory generates the key pair once. Keeping the keys in a plain
// holder avoids importing jose from inside vi.hoisted, which would resolve to
// the mocked module and deadlock while the factory awaits itself.
const keyHolder = vi.hoisted(() => ({
  publicKey: null as unknown,
  privateKey: null as unknown,
}));

vi.mock("jose", async (importOriginal) => {
  const actual = await importOriginal<typeof import("jose")>();
  const pair = await actual.generateKeyPair("ES256", { extractable: true });
  keyHolder.publicKey = pair.publicKey;
  keyHolder.privateKey = pair.privateKey;
  return {
    ...actual,
    // jwtVerify accepts a KeyLike directly; returning the public key here
    // avoids a network JWKS fetch while keeping signature verification real.
    createRemoteJWKSet: () => pair.publicKey,
  };
});

const { authenticate, optionalAuthenticate } = await import("./authenticate.js");

const userId = randomUUID();

async function signToken(
  overrides: {
    subject?: string;
    issuer?: string;
    audience?: string;
    expiresIn?: string | number;
    email?: string;
    metadata?: Record<string, unknown>;
  } = {}
): Promise<string> {
  return new SignJWT({
    email: overrides.email ?? "auth@example.com",
    user_metadata: overrides.metadata ?? { name: "Auth User" },
  })
    .setProtectedHeader({ alg: "ES256" })
    .setSubject(overrides.subject ?? userId)
    .setIssuer(overrides.issuer ?? `${SUPABASE_URL}/auth/v1`)
    .setAudience(overrides.audience ?? "authenticated")
    .setIssuedAt()
    .setExpirationTime(overrides.expiresIn ?? "5m")
    .sign(keyHolder.privateKey as CryptoKey);
}

function requestWith(token?: string): AuthRequest {
  return {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  } as AuthRequest;
}

function nextSpy() {
  return vi.fn() as unknown as NextFunction & {
    mock: { calls: unknown[][] };
  };
}

describe("auth middleware", () => {
  beforeAll(async () => {
    process.env.SUPABASE_URL = SUPABASE_URL;
    await resetDatabase();
  });

  afterAll(async () => {
    await resetDatabase();
    await closeDatabase();
  });

  beforeEach(async () => {
    await db.delete(users);
    await db.insert(users).values({
      id: userId,
      email: "auth@example.com",
      name: "Auth User",
      username: "authuser",
    });
  });

  it("attaches the profile for a valid access token", async () => {
    const req = requestWith(await signToken());
    const next = nextSpy();

    await authenticate(req, {} as Response, next);

    expect(next.mock.calls[0][0]).toBeUndefined();
    expect(req.user).toMatchObject({
      id: userId,
      userId,
      email: "auth@example.com",
      username: "authuser",
    });
    expect(req.userId).toBe(userId);
  });

  it("bootstraps a Google profile from full_name and picture claims", async () => {
    const googleId = randomUUID();
    const req = requestWith(
      await signToken({
        subject: googleId,
        email: "google@example.com",
        metadata: {
          full_name: "Google User",
          picture: "https://example.com/pic.png",
        },
      })
    );
    const next = nextSpy();

    await authenticate(req, {} as Response, next);

    expect(next.mock.calls[0][0]).toBeUndefined();
    expect(req.user).toMatchObject({
      id: googleId,
      userId: googleId,
      name: "Google User",
      email: "google@example.com",
      image: "https://example.com/pic.png",
    });
    expect(req.user?.username).toMatch(/^[a-z0-9_]{3,30}$/);
  });

  it("rejects a missing bearer token", async () => {
    const req = requestWith();
    const next = nextSpy();

    await authenticate(req, {} as Response, next);

    expect(next.mock.calls[0][0]).toBeInstanceOf(UnauthorizedError);
    expect(req.user).toBeUndefined();
  });

  it("rejects a token signed by another key", async () => {
    const { generateKeyPair, SignJWT: OtherSignJWT } = await import("jose");
    const other = await generateKeyPair("ES256");
    const token = await new OtherSignJWT({ email: "auth@example.com" })
      .setProtectedHeader({ alg: "ES256" })
      .setSubject(userId)
      .setIssuer(`${SUPABASE_URL}/auth/v1`)
      .setAudience("authenticated")
      .setExpirationTime("5m")
      .sign(other.privateKey);

    const next = nextSpy();
    await authenticate(requestWith(token), {} as Response, next);

    expect(next.mock.calls[0][0]).toBeInstanceOf(UnauthorizedError);
  });

  it("rejects an expired token", async () => {
    const next = nextSpy();
    await authenticate(
      requestWith(await signToken({ expiresIn: "-5m" })),
      {} as Response,
      next
    );

    expect(next.mock.calls[0][0]).toBeInstanceOf(UnauthorizedError);
  });

  it("rejects a token with the wrong issuer or audience", async () => {
    const wrongIssuer = nextSpy();
    await authenticate(
      requestWith(await signToken({ issuer: "https://attacker.example/auth/v1" })),
      {} as Response,
      wrongIssuer
    );
    expect(wrongIssuer.mock.calls[0][0]).toBeInstanceOf(UnauthorizedError);

    const wrongAudience = nextSpy();
    await authenticate(
      requestWith(await signToken({ audience: "service_role" })),
      {} as Response,
      wrongAudience
    );
    expect(wrongAudience.mock.calls[0][0]).toBeInstanceOf(UnauthorizedError);
  });

  it("treats missing or invalid tokens as anonymous in optional auth", async () => {
    const anonymous = requestWith();
    const anonymousNext = nextSpy();
    await optionalAuthenticate(anonymous, {} as Response, anonymousNext);
    expect(anonymousNext).toHaveBeenCalledWith();
    expect(anonymous.userId).toBeUndefined();

    const invalid = requestWith("not-a-jwt");
    const invalidNext = nextSpy();
    await optionalAuthenticate(invalid, {} as Response, invalidNext);
    expect(invalidNext).toHaveBeenCalledWith();
    expect(invalid.userId).toBeUndefined();
  });
});
