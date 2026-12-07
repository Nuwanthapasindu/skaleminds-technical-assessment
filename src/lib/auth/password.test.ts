import { describe, expect, it } from "vitest";
import {
  generateTempPassword,
  hashPassword,
  validatePassword,
  verifyAgainstDummy,
  verifyPassword,
} from "./password";

describe("validatePassword", () => {
  const ctx = { empNo: "EMP1050", name: "Prabath Rathnayake", email: "prabath.r@abc.lk" };
  it("accepts a long passphrase", () => {
    expect(validatePassword("correct horse battery staple", ctx)).toEqual([]);
  });
  it("rejects short passwords", () => {
    expect(validatePassword("Short1!", ctx)).not.toEqual([]);
  });
  it("rejects very long passwords", () => {
    expect(validatePassword("a1".repeat(80), ctx)).not.toEqual([]);
  });
  it("rejects common and repeated passwords", () => {
    expect(validatePassword("password1234", ctx)).not.toEqual([]);
    expect(validatePassword("aaaaaaaaaaaaaa", ctx)).not.toEqual([]);
  });
  it("rejects passwords containing identity details", () => {
    expect(validatePassword("my-emp1050-secret-x", ctx)).not.toEqual([]);
    expect(validatePassword("prabath-loves-leave", ctx)).not.toEqual([]);
    expect(validatePassword("x-rathnayake-9-zz-q", ctx)).not.toEqual([]);
  });
  it("does not impose composition rules", () => {
    expect(validatePassword("alllowercasewordsonly", { empNo: "EMP1" })).toEqual([]);
  });
});

describe("hashing", () => {
  it("round-trips and rejects wrong passwords", async () => {
    const h = await hashPassword("correct horse battery staple");
    expect(h.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword(h, "correct horse battery staple")).toBe(true);
    expect(await verifyPassword(h, "wrong horse battery staple")).toBe(false);
  });
  it("returns false for a malformed hash", async () => {
    expect(await verifyPassword("not-a-hash", "x")).toBe(false);
  });
  it("dummy verification never succeeds", async () => {
    expect(await verifyAgainstDummy("anything")).toBe(false);
  });
});

describe("generateTempPassword", () => {
  it("is 16 chars from the unambiguous alphabet and unique", () => {
    const a = generateTempPassword();
    const b = generateTempPassword();
    expect(a).toHaveLength(16);
    expect(a).toMatch(/^[A-HJ-NP-Za-km-z2-9]+$/);
    expect(a).not.toBe(b);
  });
  it("passes the password policy", () => {
    for (let i = 0; i < 50; i++) expect(validatePassword(generateTempPassword())).toEqual([]);
  });
});
