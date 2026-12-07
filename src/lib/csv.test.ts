import { describe, expect, it } from "vitest";
import { csvCell, toCsv } from "./csv";

describe("csv", () => {
  it("neutralises spreadsheet formulas", () => {
    for (const bad of ["=1+1", "+cmd", "-2", "@SUM(A1)", "\tx", '=HYPERLINK("http://x")']) {
      expect(csvCell(bad).startsWith(`"'`)).toBe(true);
    }
  });
  it("escapes quotes and leaves plain text alone", () => {
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(toCsv([["EMP1", "Ab Cd"]])).toBe('"EMP1","Ab Cd"');
  });
});
