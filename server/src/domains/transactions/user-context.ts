import { NotFoundError } from "../../common/errors/index.js";
import { findUserById } from "../users/repository.js";

export interface TransactionUserContext {
  userId: string;
  name: string;
  email: string;
  username: string | null;
}

export async function getUserContext(userId: string): Promise<TransactionUserContext> {
  const user = await findUserById(userId);
  if (!user) throw new NotFoundError("User");
  return {
    userId: user.id,
    name: user.name || "Ledg User",
    email: user.email,
    username: user.username ?? null,
  };
}
