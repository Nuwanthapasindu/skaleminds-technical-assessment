import { createHash } from "node:crypto";
import type { Db } from "@/lib/db";

export const LOCKOUT_THRESHOLD = 5; // consecutive failures per account
export const LOCKOUT_MINUTES = 15;
const WINDOW_MINUTES = 15;
const IDENTIFIER_LIMIT = 10; // failures per identifier (known or not) per window
const IP_LIMIT = 30; // failures per client address per window

export function normaliseIdentifier(raw: string): string {
  return raw.trim().toLowerCase().slice(0, 254);
}

export function hashIdentifier(identifier: string): string {
  return createHash("sha256").update(normaliseIdentifier(identifier)).digest("hex");
}

/**
 * True when this identifier or address has failed too often recently.
 * Counting by identifier hash (not by account) means unknown identifiers are
 * throttled identically, so throttling does not reveal which accounts exist.
 */
export async function isThrottled(db: Db, identifierHash: string, ip: string): Promise<boolean> {
  const since = new Date(Date.now() - WINDOW_MINUTES * 60_000);
  // Without a trusted proxy header every visitor shares one placeholder address;
  // counting that bucket would let anyone lock everybody out, so skip it.
  const ipKnown = ip !== "local" && ip !== "unknown";
  const [byIdent, byIp] = await Promise.all([
    db.loginAttempt.count({ where: { success: false, at: { gt: since }, identifierHash } }),
    ipKnown ? db.loginAttempt.count({ where: { success: false, at: { gt: since }, ip } }) : Promise.resolve(0),
  ]);
  return byIdent >= IDENTIFIER_LIMIT || byIp >= IP_LIMIT;
}

export async function recordAttempt(db: Db, identifierHash: string, ip: string, success: boolean): Promise<void> {
  await db.loginAttempt.create({ data: { identifierHash, ip, success } });
}
