import { Suspense, type ReactNode } from "react";
import { Skeleton } from "@/components/ui";
import { AppNav } from "./app-nav";

// The layout is a static shell. The nav reads the session, so it streams in
// behind its own Suspense. The page area is covered by the loading.tsx files in
// this folder and in each page folder (see ./loading.tsx).
export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-dvh lg:flex">
      <Suspense fallback={<Skeleton className="h-16 rounded-none lg:h-dvh lg:w-64" />}>
        <AppNav />
      </Suspense>
      <main className="min-w-0 flex-1 px-4 py-6 lg:px-8 lg:py-8">
        <div className="mx-auto max-w-6xl">{children}</div>
      </main>
    </div>
  );
}
