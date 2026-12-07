import { hash, verify } from "@node-rs/argon2";
import { randomInt } from "node:crypto";

// OWASP minimum for argon2id: m=19 MiB, t=2, p=1. We go a little higher on
// memory. `algorithm: 2` is Argon2id in @node-rs/argon2.
const ARGON_OPTIONS = {
  algorithm: 2,
  memoryCost: 32 * 1024, // KiB
  timeCost: 3,
  parallelism: 1,
} as const;

export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

export function hashPassword(password: string): Promise<string> {
  return hash(password, ARGON_OPTIONS);
}

export async function verifyPassword(passwordHash: string, password: string): Promise<boolean> {
  try {
    return await verify(passwordHash, password);
  } catch {
    return false;
  }
}

// Verified against when the account does not exist, so a miss costs the same
// time as a wrong password and does not reveal which identifiers are valid.
let dummyHash: Promise<string> | undefined;
export function verifyAgainstDummy(password: string): Promise<boolean> {
  dummyHash ??= hashPassword("dummy-password-for-timing-equalisation");
  return dummyHash.then((h) => verifyPassword(h, password));
}

const COMMON = new Set(
  [
    "password", "password1", "password12", "password123", "password1234", "passw0rd1234",
    "123456789012", "1234567890123", "123456789", "1234567890", "qwertyuiop12", "qwertyuiopas",
    "qwerty123456", "iloveyou1234", "letmein12345", "welcome12345", "welcome123456", "admin1234567",
    "administrator", "changeme1234", "changeme12345", "abcdefghijkl", "abcd12345678", "111111111111",
    "000000000000", "aaaaaaaaaaaa", "p@ssw0rd1234", "p@ssword1234", "monkey123456", "dragon123456",
    "football1234", "baseball1234", "sunshine1234", "princess1234", "trustno1trustno1", "companyname123",
    "abctechnologies", "abc@technologies", "abc123456789", "leave1234567", "leavemanagement",
  ].map((p) => p.toLowerCase()),
);

export interface PasswordContext {
  empNo?: string | null;
  name?: string | null;
  email?: string | null;
}

/** Returns a list of problems; empty means the password is acceptable. */
export function validatePassword(password: string, ctx: PasswordContext = {}): string[] {
  const problems: string[] = [];
  if (password.length < PASSWORD_MIN) problems.push(`Use at least ${PASSWORD_MIN} characters.`);
  if (password.length > PASSWORD_MAX) problems.push(`Use at most ${PASSWORD_MAX} characters.`);

  const lower = password.toLowerCase();
  if (COMMON.has(lower)) problems.push("That password is too common.");
  if (/^(.)\1+$/.test(password)) problems.push("Do not repeat a single character.");
  if (new Set(password).size < 5 && password.length >= PASSWORD_MIN) {
    problems.push("Use a wider mix of characters.");
  }

  const mentions: Array<[string | null | undefined, string]> = [
    [ctx.empNo, "your employee number"],
    [ctx.email?.split("@")[0], "your email name"],
  ];
  for (const [value, label] of mentions) {
    if (value && value.length >= 4 && lower.includes(value.toLowerCase())) {
      problems.push(`Do not include ${label} in your password.`);
    }
  }
  if (ctx.name) {
    for (const part of ctx.name.toLowerCase().split(/\s+/)) {
      if (part.length >= 4 && lower.includes(part)) {
        problems.push("Do not include your name in your password.");
        break;
      }
    }
  }
  return problems;
}

// Unambiguous characters only (no 0/O, 1/l/I) so it can be read from a sheet.
const TEMP_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";

/** Random one-time password, 16 characters, from a CSPRNG. */
export function generateTempPassword(length = 16): string {
  let out = "";
  for (let i = 0; i < length; i++) out += TEMP_ALPHABET[randomInt(TEMP_ALPHABET.length)];
  return out;
}
