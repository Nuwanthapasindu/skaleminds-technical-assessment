import { Prisma } from "@/lib/db";

/**
 * Object-level scoping, enforced in SQL. Client-supplied ids are never trusted:
 * queries always intersect with the set of employees the acting user may see.
 *
 *  - org:  everyone (HR manager, GM)
 *  - team: self + everyone below them in the reporting line (managers)
 *  - self: self only
 *
 * Returns a boolean SQL fragment over `<alias>.id`.
 */
export function employeeScope(scope: "org" | "team" | "self", alias: string, userId: number): Prisma.Sql {
  const col = Prisma.raw(`${alias}.id`);
  if (scope === "org") return Prisma.sql`TRUE`;
  if (scope === "self") return Prisma.sql`${col} = ${userId}`;
  return Prisma.sql`(${col} = ${userId} OR ${col} IN (
    WITH RECURSIVE sub(id) AS (
      SELECT id FROM employees WHERE reporting_manager_id = ${userId}
      UNION
      SELECT e.id FROM employees e JOIN sub s ON e.reporting_manager_id = s.id
    ) SELECT id FROM sub))`;
}
