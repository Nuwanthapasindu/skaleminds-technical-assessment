"use client";

import { useState, useTransition } from "react";
import { cancelRequestAction } from "../actions";
import { Button } from "@/components/ui";

export function CancelButton({ requestId, label }: { requestId: number; label: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div>
      <Button
        tone="secondary"
        className="px-2.5 py-1 text-xs"
        disabled={pending}
        aria-label={`Cancel request ${label}`}
        onClick={() => {
          if (!window.confirm(`Cancel request ${label}?`)) return;
          setError(null);
          start(async () => {
            const res = await cancelRequestAction(requestId);
            if (!res.ok) setError(res.error);
          });
        }}
      >
        {pending ? "Cancelling…" : "Cancel"}
      </Button>
      {error ? <p className="mt-1 text-xs text-danger">{error}</p> : null}
    </div>
  );
}
