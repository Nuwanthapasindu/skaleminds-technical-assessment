"use client";

import { useId, useState, type ComponentProps } from "react";
import { Input } from "./ui";

type Props = Omit<ComponentProps<"input">, "type" | "id"> & { label: string; hint?: string };

/**
 * Labelled password input with a show/hide button. The button sits outside the
 * <label>, so it does not become part of the input's accessible name.
 */
export function PasswordField({ label, hint, ...props }: Props) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const action = `${visible ? "Hide" : "Show"} ${label.toLowerCase()}`;

  return (
    <div className="text-sm">
      <label htmlFor={id} className="mb-1 block font-medium">
        {label}
      </label>
      <div className="relative">
        <Input
          {...props}
          id={id}
          type={visible ? "text" : "password"}
          // A revealed password must not be spell-checked or auto-capitalised.
          spellCheck={false}
          autoCapitalize="none"
          autoCorrect="off"
          className="pr-11"
        />
        <button
          type="button"
          onClick={() => setVisible((v) => !v)}
          aria-label={action}
          aria-controls={id}
          title={action}
          className="absolute inset-y-0 right-0 grid w-10 place-items-center rounded-r-lg text-muted hover:text-foreground"
        >
          <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
            <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
            <circle cx="12" cy="12" r="3" />
            {visible ? <path d="M4 4l16 16" /> : null}
          </svg>
        </button>
      </div>
      {hint ? <span className="mt-1 block text-xs text-muted">{hint}</span> : null}
    </div>
  );
}
