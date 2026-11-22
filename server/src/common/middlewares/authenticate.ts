import type { NextFunction, Request, Response } from "express";
import { fromNodeHeaders } from "better-auth/node";

import { UnauthorizedError } from "../errors/index.js";
import { getAuth } from "../../auth.js";
import { resolveUserIdFromAuth } from "../../domains/users/repository.js";

export interface AuthRequest extends Request {
  userId?: string;
  user?: {
    id: string;
    name: string;
    username?: string | null;
    /** App user id — the id that transactions and spaces reference. */
    userId?: string | null;
    email: string;
    image?: string | null;
    emailVerified?: boolean;
  };
}

export async function authenticate(req: AuthRequest, _res: Response, next: NextFunction) {
  try {
    const auth = await getAuth();
    const session = await auth.api.getSession({
      headers: fromNodeHeaders(req.headers),
    });

    if (!session) {
      throw new UnauthorizedError("Invalid or missing session");
    }

    req.userId = await resolveUserIdFromAuth(session.user);
    req.user = session.user;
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
    const auth = await getAuth();
    const session = await auth.api
      .getSession({
        headers: fromNodeHeaders(req.headers),
      })
      .catch(() => null);

    if (session?.user) {
      req.user = session.user;
      req.userId = await resolveUserIdFromAuth(session.user).catch(() => undefined);
    }
    next();
  } catch {
    next();
  }
}
