import { PageSkeleton } from "./page-skeleton";

// Every page reads the session and the database, so it has to stream in behind a
// <Suspense> boundary. This one covers the first load. It is NOT enough on its
// own: once it has been revealed, a later navigation below it needs a closer
// boundary, so each page folder also has its own loading.tsx. Add one with every
// new page, or Next reports "uncached data during a navigation".
export default function Loading() {
  return <PageSkeleton />;
}
