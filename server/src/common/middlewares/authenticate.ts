import type { NextFunction, Request, Response } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";

import { UnauthorizedError } from "../errors/index.js";
import { getSupabaseUrl } from "../../config/env.js";
import {
  ensureUserBootstrap,
  type AuthenticatedUser,
} from "../../domains/users/bootstrap.js";

export interface AuthRequest extends Request {
  userId?: string;
  user?: AuthenticatedUser;
}

let jwks: ReturnType<typeof createRemoteJWKSet> | null = null;
let jwksUrl: string | null = null;

function getJwks(): ReturnType<typeof createRemoteJWKSet> {
  const url = `${getSupabaseUrl()}/auth/v1/.well-known/jwks.json`;
  if (!jwks || jwksUrl !== url) {
    jwks = createRemoteJWKSet(new URL(url));
    jwksUrl = url;
  }
  return jwks;
}

/** Verifies a Supabase access token and returns its claims. */
export async function verifyAccessToken(token: string) {
  const supabaseUrl = getSupabaseUrl();
  const { payload } = await jwtVerify(token, getJwks(), {
    issuer: `${supabaseUrl}/auth/v1`,
    audience: "authenticated",
    clockTolerance: 60,
  });
  return payload;
}

function bearerToken(header: string | undefined): string | null {
  if (!header) return null;
  const [scheme, token] = header.split(" ");
  return scheme?.toLowerCase() === "bearer" && token ? token : null;
}

function metadataString(
  metadata: Record<string, unknown>,
  ...keys: string[]
): string | undefined {
  for (const key of keys) {
    const value = metadata[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return undefined;
}

async function resolveUser(req: AuthRequest): Promise<AuthenticatedUser> {
  const token = bearerToken(req.headers.authorization);
  if (!token) throw new UnauthorizedError("Invalid or missing session");

  let payload: Awaited<ReturnType<typeof verifyAccessToken>>;
  try {
    payload = await verifyAccessToken(token);
  } catch {
    throw new UnauthorizedError("Invalid or missing session");
  }

  if (!payload.sub) {
    throw new UnauthorizedError("Invalid or missing session");
  }

  const metadata =
    payload.user_metadata && typeof payload.user_metadata === "object"
      ? (payload.user_metadata as Record<string, unknown>)
      : {};

  return ensureUserBootstrap({
    id: payload.sub,
    email: typeof payload.email === "string" ? payload.email : undefined,
    name: metadataString(metadata, "name", "full_name"),
    username: metadataString(metadata, "username", "preferred_username"),
    image: metadataString(metadata, "avatar_url", "picture"),
    emailVerified:
      typeof payload.email_verified === "boolean" ? payload.email_verified : undefined,
  });
}

export async function authenticate(req: AuthRequest, _res: Response, next: NextFunction) {
  try {
    const user = await resolveUser(req);
    req.user = user;
    req.userId = user.id;
    next();
  } catch (error) {
    next(error);
  }
}

export async function optionalAuthenticate(
  req: AuthRequest,
  _res: Response,
  next: NextFunction
) {
  try {
    const user = await resolveUser(req);
    req.user = user;
    req.userId = user.id;
  } catch {
    // Anonymous request: public routes stay reachable.
  }
  next();
}
