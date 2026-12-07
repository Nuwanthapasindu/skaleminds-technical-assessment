import type { Metadata } from "next";
import { requireRole } from "@/lib/auth/dal";
import { listHolidays } from "@/lib/admin";
import { Card, EmptyState, PageHeader, TableWrap, formatDate, tableClass, tdClass, thClass } from "@/components/ui";
import { AddHoliday, DeleteHoliday } from "./holiday-controls";

export const metadata: Metadata = { title: "Holidays" };

export default async function HolidaysPage() {
  await requireRole("hr_manager");
  const holidays = await listHolidays();
  return (
    <>
      <PageHeader title="Public holidays" description="Holidays and weekends are not counted as working days in leave requests." />
      <div className="mb-6">
        <Card title="Add a holiday">
          <AddHoliday />
        </Card>
      </div>
      {holidays.length === 0 ? (
        <EmptyState title="No holidays yet">Add Poya days and other public holidays so working days are counted correctly.</EmptyState>
      ) : (
        <TableWrap>
          <table className={tableClass}>
            <thead>
              <tr>
                <th className={thClass} scope="col">Date</th>
                <th className={thClass} scope="col">Holiday</th>
                <th className={thClass} scope="col"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {holidays.map((h) => (
                <tr key={h.date}>
                  <td className={tdClass}>{formatDate(h.date)}</td>
                  <td className={tdClass}>{h.name}</td>
                  <td className={`${tdClass} text-right`}>
                    <DeleteHoliday date={h.date} name={h.name} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      )}
    </>
  );
}
