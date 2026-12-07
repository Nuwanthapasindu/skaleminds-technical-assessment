"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getActionUser } from "@/lib/auth/dal";
import { getClientIp } from "@/lib/auth/cookie";
import { todayInCompanyTz } from "@/lib/env";
import {
  addHoliday,
  deleteHoliday,
  resetPassword,
  setEmployeeActive,
  setEmployeeEmail,
  type HrActor,
} from "@/lib/admin";
import { applyStructure, discardStructure, previewStructure } from "@/lib/structure-import/service";
import { MAX_UPLOAD_BYTES } from "@/lib/structure-import/zip-guard";
import type { ImportReport } from "@/lib/structure-import/types";
import type { ApplyResult } from "@/lib/structure-import/apply";

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const SIGN_IN_AGAIN = "Your session has ended. Please sign in again.";

async function hrActor(): Promise<HrActor | null> {
  const user = await getActionUser();
  if (!user) return null;
  return { id: user.id, accessRole: user.accessRole, ip: await getClientIp() };
}

const id = z.number().int().positive();

// --- Structure upload --------------------------------------------------------

export async function previewStructureAction(
  formData: FormData,
): Promise<Result<{ batchId: number | null; report: ImportReport; canApply: boolean }>> {
  const actor = await hrActor();
  if (!actor) return { ok: false, error: SIGN_IN_AGAIN };

  const file = formData.get("file");
  if (!(file instanceof File)) return { ok: false, error: "Choose an .xlsx file to upload." };
  if (!/\.xlsx$/i.test(file.name)) return { ok: false, error: "Only .xlsx workbooks are accepted." };
  if (file.size === 0) return { ok: false, error: "The file is empty." };
  if (file.size > MAX_UPLOAD_BYTES) return { ok: false, error: "The file is larger than 5 MB." };

  const bytes = new Uint8Array(await file.arrayBuffer());
  return previewStructure(actor, file.name, bytes, todayInCompanyTz());
}

export async function applyStructureAction(batchId: unknown): Promise<Result<ApplyResult>> {
  const actor = await hrActor();
  if (!actor) return { ok: false, error: SIGN_IN_AGAIN };
  const parsed = id.safeParse(batchId);
  if (!parsed.success) return { ok: false, error: "That upload was not found." };
  const result = await applyStructure(actor, parsed.data, todayInCompanyTz());
  if (result.ok) {
    for (const p of ["/admin/structure", "/admin/users", "/admin/balances", "/dashboard"]) revalidatePath(p);
  }
  return result;
}

export async function discardStructureAction(batchId: unknown): Promise<Result> {
  const actor = await hrActor();
  if (!actor) return { ok: false, error: SIGN_IN_AGAIN };
  const parsed = id.safeParse(batchId);
  if (!parsed.success) return { ok: true };
  return discardStructure(actor, parsed.data);
}

// --- Users -----------------------------------------------------------------------

export async function setEmailAction(employeeId: unknown, email: unknown): Promise<Result> {
  const actor = await hrActor();
  if (!actor) return { ok: false, error: SIGN_IN_AGAIN };
  const eid = id.safeParse(employeeId);
  if (!eid.success || typeof email !== "string") return { ok: false, error: "Invalid request." };
  const r = await setEmployeeEmail(actor, eid.data, email);
  if (r.ok) revalidatePath("/admin/users");
  return r;
}

export async function resetPasswordAction(
  employeeId: unknown,
): Promise<Result<{ empNo: string; name: string; tempPassword: string }>> {
  const actor = await hrActor();
  if (!actor) return { ok: false, error: SIGN_IN_AGAIN };
  const eid = id.safeParse(employeeId);
  if (!eid.success) return { ok: false, error: "Invalid request." };
  const r = await resetPassword(actor, eid.data);
  if (r.ok) revalidatePath("/admin/users");
  return r;
}

export async function setActiveAction(employeeId: unknown, active: unknown): Promise<Result> {
  const actor = await hrActor();
  if (!actor) return { ok: false, error: SIGN_IN_AGAIN };
  const eid = id.safeParse(employeeId);
  if (!eid.success || typeof active !== "boolean") return { ok: false, error: "Invalid request." };
  const r = await setEmployeeActive(actor, eid.data, active);
  if (r.ok) {
    revalidatePath("/admin/users");
    revalidatePath("/dashboard");
  }
  return r;
}

// --- Holidays ----------------------------------------------------------------------

export async function addHolidayAction(input: unknown): Promise<Result> {
  const actor = await hrActor();
  if (!actor) return { ok: false, error: SIGN_IN_AGAIN };
  const r = await addHoliday(actor, input);
  if (r.ok) revalidatePath("/admin/holidays");
  return r;
}

export async function deleteHolidayAction(date: unknown): Promise<Result> {
  const actor = await hrActor();
  if (!actor) return { ok: false, error: SIGN_IN_AGAIN };
  if (typeof date !== "string") return { ok: false, error: "Invalid request." };
  const r = await deleteHoliday(actor, date);
  if (r.ok) revalidatePath("/admin/holidays");
  return r;
}
