export interface Issue {
  /** 1-based spreadsheet row, when the issue belongs to one. */
  row?: number;
  sheet?: string;
  message: string;
}

export interface OpeningBalances {
  annualEntitlement: number | null;
  annualBf: number;
  annualTaken: number;
  casualEntitlement: number | null;
  casualTaken: number;
  medicalEntitlement: number | null;
  medicalTaken: number;
  noPayTaken: number;
}

export interface ParsedEmployee {
  row: number;
  empNo: string;
  name: string;
  department: string;
  team: string;
  designation: string | null;
  reportingManager: string | null;
  location: string | null;
  /** YYYY-MM-DD, or null when the cell could not be read as a date. */
  joinDate: string | null;
  employmentType: string;
  email: string | null;
  opening: OpeningBalances | null;
}

export interface ParsedTeam {
  row: number;
  department: string;
  team: string;
  manager: string | null;
  location: string | null;
}

export interface ParsedWorkbook {
  asOf: string | null;
  employees: ParsedEmployee[];
  teams: ParsedTeam[];
  hasOpening: boolean;
  /** Problems found while reading (missing sheets/columns, unreadable cells). */
  errors: Issue[];
  warnings: Issue[];
}

/** What gets stored for the confirm step; everything needed to apply. */
export interface ImportPlan {
  asOf: string;
  year: number;
  hasOpening: boolean;
  employees: ParsedEmployee[];
  teams: ParsedTeam[];
}

export interface ReconciliationDiff {
  empNo: string;
  name: string;
  leaveType: "annual" | "casual" | "medical";
  computed: number;
  workbook: number;
}

export interface ImportReport {
  errors: Issue[];
  warnings: Issue[];
  asOf: string | null;
  counts: {
    employees: number;
    newEmployees: number;
    updatedEmployees: number;
    departments: number;
    newDepartments: number;
    teams: number;
    newTeams: number;
  };
  tree: Array<{
    department: string;
    teams: Array<{ team: string; manager: string | null; headcount: number }>;
  }>;
  reconciliation: { checked: number; differences: ReconciliationDiff[] } | null;
}

/** Facts about the current database the validator needs. */
export interface DbContext {
  employees: Array<{ id: number; empNo: string; name: string; email: string | null; accessRole: string }>;
  departments: string[];
  teams: Array<{ department: string; team: string }>;
}
