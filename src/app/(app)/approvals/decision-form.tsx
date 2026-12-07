"use client";

import { useState, useTransition } from "react";
import { approveAction, markProofAction, rejectAction } from "../actions";
import { Button, Textarea } from "@/components/ui";

export function DecisionForm({
  requestId,
  canOverride,
  shortNotice,
  proofPending,
  canMarkProof,
}: {
  requestId: number;
  canOverride: boolean;
  shortNotice: boolean;
  proofPending: boolean;
  canMarkProof: boolean;
}) {
  const [comment, setComment] = useState("");
  const [override, setOverride] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function decide(kind: "approve" | "reject") {
    setError(null);
    start(async () => {
      const res =
        kind === "approve"
          ? await approveAction({ requestId, comment, override })
          : await rejectAction({ requestId, comment });
      if (!res.ok) setError(res.error);
    });
  }

  return (
    <div className="space-y-2">
      <Textarea
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        maxLength={500}
        placeholder="Comment (optional, sent to the employee on rejection)"
        aria-label="Comment"
        className="min-h-14 text-xs"
      />
      {canOverride && shortNotice ? (
        <label className="flex items-center gap-2 text-xs">
          <input type="checkbox" checked={override} onChange={(e) => setOverride(e.target.checked)} className="size-4 accent-[var(--primary)]" />
          Override the 3-working-day notice rule
        </label>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button className="px-3 py-1.5 text-xs" disabled={pending} onClick={() => decide("approve")}>
          Approve
        </Button>
        <Button tone="danger" className="px-3 py-1.5 text-xs" disabled={pending} onClick={() => decide("reject")}>
          Reject
        </Button>
        {canMarkProof && proofPending ? (
          <Button
            tone="secondary"
            className="px-3 py-1.5 text-xs"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const res = await markProofAction(requestId);
                if (!res.ok) setError(res.error);
              })
            }
          >
            Mark proof received
          </Button>
        ) : null}
      </div>
      {error ? (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
