// Plain constants live outside the "use client" chart module so server components
// can read them as real values (importing from a client module yields a reference).
export interface Series {
  key: string;
  label: string;
  color: string; // CSS colour, usually a var(--c-*)
}

export const LEAVE_SERIES: Series[] = [
  { key: "annual", label: "Annual", color: "var(--c-annual)" },
  { key: "casual", label: "Casual", color: "var(--c-casual)" },
  { key: "medical", label: "Medical", color: "var(--c-medical)" },
  { key: "no_pay", label: "No-pay", color: "var(--c-nopay)" },
];
