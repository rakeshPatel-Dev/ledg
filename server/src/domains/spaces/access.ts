import {
  ForbiddenError,
  NotFoundError,
  BadRequestError,
} from "../../common/errors/index.js";
import { isUuid, type SpaceRole } from "../../shared/index.js";
import * as spaceRepository from "./repository.js";
import type { SpaceRecord } from "./repository.js";

export interface SpaceAccess {
  space: SpaceRecord;
  role: SpaceRole;
}

export async function resolveSpaceAccess(
  spaceId: string,
  userId: string
): Promise<SpaceAccess | null> {
  if (!isUuid(spaceId)) {
    return null;
  }

  return spaceRepository.findSpaceForUser(spaceId, userId);
}

export async function assertSpaceAccess(
  spaceId: string,
  userId: string
): Promise<SpaceAccess> {
  if (!isUuid(spaceId)) {
    throw new BadRequestError("Invalid space id");
  }

  const access = await resolveSpaceAccess(spaceId, userId);
  if (!access) {
    throw new NotFoundError("Space");
  }

  return access;
}

export async function assertSpaceOwner(
  spaceId: string,
  userId: string
): Promise<SpaceRecord> {
  if (!isUuid(spaceId)) {
    throw new BadRequestError("Invalid space id");
  }

  const access = await assertSpaceAccess(spaceId, userId);
  if (access.role !== "owner") {
    throw new ForbiddenError("Only the space owner can perform this action");
  }

  return access.space;
}
