import crypto from "node:crypto";

import { and, count, desc, eq, gt, or } from "drizzle-orm";

import { db, type DatabaseExecutor } from "../../db/client.js";
import { spaceInvitations } from "../../db/schema.js";
import type { InvitationStatus } from "../../shared/index.js";

export interface InvitationRecord {
  id: string;
  spaceId: string;
  spaceName: string;
  inviterId: string;
  inviterName: string;
  inviterUsername: string | null;
  inviterEmail: string;
  inviteeEmail: string;
  inviteeId: string | null;
  inviteeUsername: string | null;
  role: "member";
  status: InvitationStatus;
  tokenHash: string | null;
  expiresAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface CreateInvitationInput {
  spaceId: string;
  spaceName: string;
  inviterId: string;
  inviterName: string;
  inviterUsername?: string | null;
  inviterEmail: string;
  inviteeEmail: string;
  inviteeId?: string | null;
  inviteeUsername?: string | null;
  tokenHash: string;
  expiresAt: Date;
}

export interface UpdateInvitationInput {
  spaceName?: string;
  inviterName?: string;
  inviterUsername?: string | null;
  inviteeEmail?: string;
  inviteeId?: string | null;
  inviteeUsername?: string | null;
  status?: InvitationStatus;
  tokenHash?: string | null;
  expiresAt?: Date;
}

type InvitationRow = typeof spaceInvitations.$inferSelect;

function toRecord(row: InvitationRow): InvitationRecord {
  return {
    id: row.id,
    spaceId: row.spaceId,
    spaceName: row.spaceName,
    inviterId: row.inviterId,
    inviterName: row.inviterName,
    inviterUsername: row.inviterUsername,
    inviterEmail: row.inviterEmail,
    inviteeEmail: row.inviteeEmail,
    inviteeId: row.inviteeId,
    inviteeUsername: row.inviteeUsername,
    role: "member",
    status: row.status as InvitationStatus,
    tokenHash: row.tokenHash,
    expiresAt: row.expiresAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function hashToken(rawToken: string): string {
  return crypto.createHash("sha256").update(rawToken).digest("hex");
}

export function generateInviteToken(): { rawToken: string; tokenHash: string } {
  const rawToken = crypto.randomBytes(32).toString("base64url");
  const tokenHash = hashToken(rawToken);
  return { rawToken, tokenHash };
}

export async function findPendingInvitationsByEmail(
  email: string,
  userId?: string
): Promise<InvitationRecord[]> {
  const normalized = email.toLowerCase().trim();
  const recipient = userId
    ? or(
        eq(spaceInvitations.inviteeEmail, normalized),
        eq(spaceInvitations.inviteeId, userId)
      )
    : eq(spaceInvitations.inviteeEmail, normalized);

  const rows = await db
    .select()
    .from(spaceInvitations)
    .where(
      and(
        eq(spaceInvitations.status, "pending"),
        gt(spaceInvitations.expiresAt, new Date()),
        recipient
      )
    )
    .orderBy(desc(spaceInvitations.createdAt));

  return rows.map(toRecord);
}

export async function findPendingInvitationsBySpace(
  spaceId: string
): Promise<InvitationRecord[]> {
  const rows = await db
    .select()
    .from(spaceInvitations)
    .where(
      and(
        eq(spaceInvitations.spaceId, spaceId),
        eq(spaceInvitations.status, "pending"),
        gt(spaceInvitations.expiresAt, new Date())
      )
    )
    .orderBy(desc(spaceInvitations.createdAt));

  return rows.map(toRecord);
}

export async function findInvitationById(id: string): Promise<InvitationRecord | null> {
  const [row] = await db
    .select()
    .from(spaceInvitations)
    .where(eq(spaceInvitations.id, id))
    .limit(1);
  return row ? toRecord(row) : null;
}

export async function findPendingInvitation(
  spaceId: string,
  inviteeEmail: string
): Promise<InvitationRecord | null> {
  const [row] = await db
    .select()
    .from(spaceInvitations)
    .where(
      and(
        eq(spaceInvitations.spaceId, spaceId),
        eq(spaceInvitations.inviteeEmail, inviteeEmail.toLowerCase().trim()),
        eq(spaceInvitations.status, "pending")
      )
    )
    .limit(1);
  return row ? toRecord(row) : null;
}

export async function findInvitationByTokenHash(
  tokenHash: string
): Promise<InvitationRecord | null> {
  const [row] = await db
    .select()
    .from(spaceInvitations)
    .where(
      and(
        eq(spaceInvitations.tokenHash, tokenHash),
        eq(spaceInvitations.status, "pending"),
        gt(spaceInvitations.expiresAt, new Date())
      )
    )
    .limit(1);
  return row ? toRecord(row) : null;
}

export async function countPendingInvitationsByOwner(inviterId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(spaceInvitations)
    .where(
      and(
        eq(spaceInvitations.inviterId, inviterId),
        eq(spaceInvitations.status, "pending"),
        gt(spaceInvitations.expiresAt, new Date())
      )
    );
  return row?.value ?? 0;
}

export async function countPendingInvitationsBySpace(spaceId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(spaceInvitations)
    .where(
      and(
        eq(spaceInvitations.spaceId, spaceId),
        eq(spaceInvitations.status, "pending"),
        gt(spaceInvitations.expiresAt, new Date())
      )
    );
  return row?.value ?? 0;
}

export async function createInvitation(
  input: CreateInvitationInput
): Promise<InvitationRecord> {
  const [row] = await db
    .insert(spaceInvitations)
    .values({
      spaceId: input.spaceId,
      spaceName: input.spaceName,
      inviterId: input.inviterId,
      inviterName: input.inviterName,
      inviterUsername: input.inviterUsername ?? null,
      inviterEmail: input.inviterEmail.toLowerCase().trim(),
      inviteeEmail: input.inviteeEmail.toLowerCase().trim(),
      inviteeId: input.inviteeId ?? null,
      inviteeUsername: input.inviteeUsername ?? null,
      role: "member",
      status: "pending",
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt,
    })
    .returning();
  return toRecord(row);
}

export async function updateInvitation(
  id: string,
  data: UpdateInvitationInput,
  executor: DatabaseExecutor = db
): Promise<InvitationRecord | null> {
  const [row] = await executor
    .update(spaceInvitations)
    .set({ ...data, updatedAt: new Date() })
    .where(eq(spaceInvitations.id, id))
    .returning();
  return row ? toRecord(row) : null;
}
