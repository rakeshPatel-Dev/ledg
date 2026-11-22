import {
  ConflictError,
  NotFoundError,
  BadRequestError,
} from "../../common/errors/index.js";
import * as spaceRepository from "./repository.js";
import { assertSpaceAccess, assertSpaceOwner } from "./access.js";
import { inviteMember } from "../invitations/service.js";
import * as notificationService from "../notifications/service.js";
import { invalidateDashboardCache } from "../analytics/cache.js";
import { logger } from "../../config/logger.js";

export interface UserContext {
  userId: string;
  email: string;
  name: string;
  username?: string | null;
}

export async function createUserSpace(
  owner: UserContext,
  data: {
    name: string;
    type: string;
    monthlyBudget?: number | null;
    inviteeIdentifiers?: string[];
  }
) {
  const count = await spaceRepository.countUserSpaces(owner.userId);

  if (count >= 10) {
    throw new ConflictError("Space limit reached (maximum 10 spaces per user)");
  }

  const space = await spaceRepository.createSpace(owner, {
    name: data.name,
    type: data.type,
    monthlyBudget: data.monthlyBudget,
  });

  const spaceId = space.id;
  const invitationResults: Array<{
    identifier: string;
    status: "invited" | "failed";
    error?: string;
  }> = [];

  if (data.inviteeIdentifiers && data.inviteeIdentifiers.length > 0) {
    const invitePromises = data.inviteeIdentifiers.map(async (identifier) => {
      try {
        await inviteMember(owner, spaceId, identifier);
        return { identifier, status: "invited" as const };
      } catch (err: unknown) {
        const errorMsg = err instanceof Error ? err.message : "Failed to invite";
        return { identifier, status: "failed" as const, error: errorMsg };
      }
    });

    const settled = await Promise.allSettled(invitePromises);
    for (const result of settled) {
      if (result.status === "fulfilled") {
        invitationResults.push(result.value);
      }
    }
  }

  // Refresh space to include updated isShared or members
  const freshSpace = await spaceRepository.findSpaceById(spaceId, owner.userId);

  await invalidateDashboardCache([
    owner.userId,
    ...(freshSpace?.members ?? space.members ?? []).map((m) => m.userId),
  ]);

  return {
    space: freshSpace || space,
    invitations: invitationResults,
  };
}

export async function getUserSpaces(userId: string) {
  // The Personal space is created once when the user is created. Do not
  // recreate it here: deleting it must stay deleted.
  return spaceRepository.findSpacesForUser(userId);
}

export async function getUserSpace(userId: string, spaceId: string) {
  const access = await assertSpaceAccess(spaceId, userId);
  return {
    ...access.space,
    role: access.role,
  };
}

export async function updateUserSpace(
  ownerId: string,
  spaceId: string,
  data: { name?: string; type?: string; monthlyBudget?: number | null }
) {
  await assertSpaceOwner(spaceId, ownerId);

  const space = await spaceRepository.updateSpace(spaceId, ownerId, data);

  if (!space) {
    throw new NotFoundError("Space");
  }

  return space;
}

export async function deleteUserSpace(
  ownerId: string,
  spaceId: string,
  confirmName: string
) {
  const space = await assertSpaceOwner(spaceId, ownerId);

  if (space.name.trim().toLowerCase() !== confirmName.trim().toLowerCase()) {
    throw new BadRequestError("Type the space name to confirm deletion");
  }

  // 1. Lease deletion state
  await spaceRepository.setSpaceDeletingLease(spaceId, ownerId);

  let deletedTransactions = 0;
  let deletedDebts = 0;
  let deletedSettlements = 0;

  try {
    // 2. Cascade delete transactions
    deletedTransactions = await spaceRepository.deleteTransactionsBySpace(spaceId);

    // 3. Cascade delete dues and settlements. Transaction ids on these rows
    // point at the transactions removed above; leaving them behind would make
    // dues survive a deleted space.
    const dues = await spaceRepository.deleteDuesBySpace(space.id);
    deletedDebts = dues.debts;
    deletedSettlements = dues.settlements;

    // 4. Outstanding invitations are removed by the space_id FK cascade when
    // the space is deleted below.

    // 5. Remove notifications that reference this space BEFORE notifying
    // members. Doing this after the notification would delete the
    // `space_deleted` message we just created.
    await spaceRepository.deleteNotificationsBySpace(spaceId);

    // 6. Notify remaining members
    const otherMembers = (space.members || []).filter((m) => m.userId !== ownerId);

    if (otherMembers.length > 0) {
      await notificationService
        .notifyMembers({
          recipientIds: otherMembers.map((m) => m.userId),
          type: "space_deleted",
          data: {
            spaceId,
            spaceName: space.name,
          },
        })
        .catch((e) =>
          logger.error({ error: e }, "Failed to notify members of space deletion")
        );
    }

    // 7. Delete Space document
    const deleted = await spaceRepository.deleteSpace(spaceId, ownerId);

    if (!deleted) {
      throw new NotFoundError("Space");
    }
  } catch (err) {
    // Restore the space so the owner can access and retry deletion
    await spaceRepository
      .clearSpaceDeletingLease(spaceId, ownerId)
      .catch((e) => logger.error({ error: e }, "Failed to clear space deleting lease"));
    throw err;
  }

  await invalidateDashboardCache([
    String(ownerId),
    ...(space.members ?? []).map((m) => m.userId),
  ]);

  return {
    id: spaceId,
    deletedTransactions,
    deletedDebts,
    deletedSettlements,
    notifiedMembers: (space.members || []).filter((m) => m.userId !== ownerId).length,
  };
}

export async function getSpaceMembers(userId: string, spaceId: string) {
  const access = await assertSpaceAccess(spaceId, userId);
  return access.space.members || [];
}

export async function addMemberByInvite(
  owner: UserContext,
  spaceId: string,
  identifier: string
) {
  await assertSpaceOwner(spaceId, owner.userId);
  return inviteMember(owner, spaceId, identifier);
}

export async function removeMember(
  owner: UserContext,
  spaceId: string,
  targetUserId: string
) {
  const space = await assertSpaceOwner(spaceId, owner.userId);

  if (owner.userId === targetUserId) {
    throw new BadRequestError(
      "Space owner cannot be removed. Transfer ownership or delete the space."
    );
  }

  const targetMember = (space.members || []).find((m) => m.userId === targetUserId);

  if (!targetMember) {
    throw new NotFoundError("Member not found in this space");
  }

  const freshSpace = await spaceRepository.removeMember(spaceId, targetMember.userId);
  if (!freshSpace) {
    throw new NotFoundError("Space");
  }

  // Notify the removed member
  await notificationService
    .notify({
      userId: targetMember.userId,
      type: "member_removed",
      data: {
        spaceId: space.id,
        spaceName: space.name,
        actorId: owner.userId,
        actorName: owner.name,
      },
    })
    .catch((e) => logger.error({ error: e }, "Failed to notify removed member"));

  await invalidateDashboardCache([
    owner.userId,
    targetMember.userId,
    ...(freshSpace?.members ?? []).map((m) => m.userId),
  ]);

  return { success: true, memberId: targetUserId };
}

export async function transferOwnership(
  owner: UserContext,
  spaceId: string,
  newOwnerUserId: string
) {
  const space = await assertSpaceOwner(spaceId, owner.userId);

  if (owner.userId === newOwnerUserId) {
    throw new BadRequestError("You are already the owner of this space");
  }

  const newOwnerMember = (space.members || []).find((m) => m.userId === newOwnerUserId);

  if (!newOwnerMember) {
    throw new BadRequestError("Target user must be an active member of this space");
  }

  const updated = await spaceRepository.transferOwnership(
    spaceId,
    owner.userId,
    newOwnerUserId
  );

  if (!updated) {
    throw new NotFoundError("Space");
  }

  // Notify new owner and former owner only
  await Promise.allSettled([
    notificationService.notify({
      userId: newOwnerUserId,
      type: "ownership_transferred",
      variant: "to_new_owner",
      data: {
        spaceId: space.id,
        spaceName: space.name,
        actorId: owner.userId,
        actorName: owner.name,
      },
    }),
    notificationService.notify({
      userId: owner.userId,
      type: "ownership_transferred",
      variant: "to_former_owner",
      data: {
        spaceId: space.id,
        spaceName: space.name,
        actorId: String(newOwnerUserId),
        actorName: newOwnerMember.name,
        recipientName: newOwnerMember.name,
      },
    }),
  ]);

  return { ...updated, role: "member" as const };
}

export async function leaveSpace(user: UserContext, spaceId: string) {
  const access = await assertSpaceAccess(spaceId, user.userId);

  if (access.role === "owner") {
    throw new ConflictError(
      "Space owner cannot leave without transferring ownership or deleting the space"
    );
  }

  const space = access.space;

  const freshSpace = await spaceRepository.removeMember(spaceId, user.userId);
  if (!freshSpace) {
    throw new NotFoundError("Space");
  }

  // Notify owner and remaining members
  const recipientIds = (freshSpace?.members || []).map((m) => m.userId);
  if (recipientIds.length > 0) {
    await notificationService
      .notifyMembers({
        recipientIds,
        type: "member_left",
        data: {
          spaceId: space.id,
          spaceName: space.name,
          actorId: user.userId,
          actorName: user.name,
        },
      })
      .catch((e) => logger.error({ error: e }, "Failed to notify members of departure"));
  }

  await invalidateDashboardCache([
    user.userId,
    ...(freshSpace?.members ?? []).map((m) => m.userId),
  ]);

  return { success: true, spaceId };
}
