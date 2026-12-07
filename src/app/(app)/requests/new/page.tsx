import type { Metadata } from "next";
import { requireUser } from "@/lib/auth/dal";
import { todayInCompanyTz } from "@/lib/env";
import { loadSettings } from "@/lib/queries";
import { PageHeader } from "@/components/ui";
import { RequestForm } from "./request-form";

export const metadata: Metadata = { title: "New request" };

export default async function NewRequestPage() {
  await requireUser();
  const settings = await loadSettings();
  return (
    <>
      <PageHeader
        title="New leave request"
        description="Choose the type and dates. Full or half days are allowed; a half day must be a single working day."
      />
      <RequestForm today={todayInCompanyTz()} noticeDays={settings.noticeAnnualDays} medicalProofDays={settings.medicalProofDays} />
    </>
  );
}
