"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getActionUser } from "@/lib/auth/dal";
import { getClientIp } from "@/lib/auth/cookie";
import { todayInCompanyTz } from "@/lib/env";
import {
  adjustBalance,
  approveRequestStep,
  cancelLeaveRequest,
  markProofReceived,
  previewRequest,
  rejectRequestStep,
  submitRequest,
  type Actor,
  type PreviewResult,
} from "@/lib/workflow";

export type ActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const SIGN_IN_AGAIN = "Your session has ended. Please sign in again.";

async function actor(): Promise<Actor | null> {
  const user = await getActionUser();
  if (!user) return null;
  return { id: user.id, accessRole: user.accessRole, active: true, ip: await getClientIp() };
}

const idSchema = z.number().int().positive();

export async function previewRequestAction(
  input: unknown,
): Promise<ActionResult<{ preview: PreviewResult }>> {
  const a = await actor();
  if (!a) return { ok: false, error: SIGN_IN_AGAIN };
  return previewRequest(a, input, todayInCompanyTz());
}

export async function submitRequestAction(input: unknown): Promise<ActionResult<{ ref: string }>> {
  const a = await actor();
  if (!a) return { ok: false, error: SIGN_IN_AGAIN };
  const result = await submitRequest(a, input, todayInCompanyTz());
  if (result.ok) {
    revalidatePath("/requests");
    revalidatePath("/dashboard");
    revalidatePath("/balances");
    return { ok: true, ref: result.ref };
  }
  return result;
}

function refresh() {
  revalidatePath("/requests");
  revalidatePath("/approvals");
  revalidatePath("/dashboard");
  revalidatePath("/balances");
}

export async function cancelRequestAction(requestId: unknown): Promise<ActionResult> {
  const a = await actor();
  if (!a) return { ok: false, error: SIGN_IN_AGAIN };
  const id = idSchema.safeParse(requestId);
  if (!id.success) return { ok: false, error: "That request was not found." };
  const result = await cancelLeaveRequest(a, id.data);
  if (result.ok) refresh();
  return result.ok ? { ok: true } : result;
}

export async function approveAction(input: {
  requestId: number;
  comment?: string;
  override?: boolean;
}): Promise<ActionResult> {
  const a = await actor();
  if (!a) return { ok: false, error: SIGN_IN_AGAIN };
  const id = idSchema.safeParse(input?.requestId);
  if (!id.success) return { ok: false, error: "That request was not found." };
  const result = await approveRequestStep(a, id.data, {
    comment: typeof input.comment === "string" ? input.comment : undefined,
    override: input.override === true,
  });
  if (result.ok) refresh();
  return result.ok ? { ok: true } : result;
}

export async function rejectAction(input: { requestId: number; comment?: string }): Promise<ActionResult> {
  const a = await actor();
  if (!a) return { ok: false, error: SIGN_IN_AGAIN };
  const id = idSchema.safeParse(input?.requestId);
  if (!id.success) return { ok: false, error: "That request was not found." };
  const result = await rejectRequestStep(a, id.data, {
    comment: typeof input.comment === "string" ? input.comment : undefined,
  });
  if (result.ok) refresh();
  return result.ok ? { ok: true } : result;
}

export async function markProofAction(requestId: unknown): Promise<ActionResult> {
  const a = await actor();
  if (!a) return { ok: false, error: SIGN_IN_AGAIN };
  const id = idSchema.safeParse(requestId);
  if (!id.success) return { ok: false, error: "That request was not found." };
  const result = await markProofReceived(a, id.data);
  if (result.ok) refresh();
  return result.ok ? { ok: true } : result;
}

export async function adjustBalanceAction(input: unknown): Promise<ActionResult> {
  const a = await actor();
  if (!a) return { ok: false, error: SIGN_IN_AGAIN };
  const result = await adjustBalance(a, input);
  if (result.ok) {
    revalidatePath("/admin/balances");
    revalidatePath("/dashboard");
    revalidatePath("/balances");
  }
  return result.ok ? { ok: true } : result;
}
