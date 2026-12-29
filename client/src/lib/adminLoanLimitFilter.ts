// Display-only filtering of the creditLimit already returned by the admin list.
// Use exact integer cents; never infer a limit from the profile, loan balance,
// H2 Score, current installments, or missing/invalid values.
export type AdminLoanLimitRow = { creditLimit?: unknown };
export type AdminLoanLimitOption = { key: string; cents: number; count: number };

export function adminLoanLimitCents(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const raw = String(value).trim();
  if (!/^\d+(?:[.,]\d{1,2})?$/.test(raw)) return null;
  const [whole, fraction = ""] = raw.replace(",", ".").split(".");
  const cents = Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  return Number.isSafeInteger(cents) && cents >= 0 ? cents : null;
}

export function adminLoanLimitOptions(rows: readonly AdminLoanLimitRow[], selected = "all"): AdminLoanLimitOption[] {
  const counts = new Map<number, number>();
  for (const row of rows) {
    const cents = adminLoanLimitCents(row.creditLimit);
    if (cents !== null) counts.set(cents, (counts.get(cents) ?? 0) + 1);
  }
  // Keep a selected filter visible even when search or an update removes its
  // last matching client. Never silently switch back to the full list.
  if (/^\d+$/.test(selected)) {
    const cents = Number(selected);
    if (Number.isSafeInteger(cents) && cents >= 0 && String(cents) === selected && !counts.has(cents)) counts.set(cents, 0);
  }
  return [...counts.entries()].sort(([a], [b]) => a - b)
    .map(([cents, count]) => ({ key: String(cents), cents, count }));
}

export function filterAdminLoanClientsByLimit<T extends AdminLoanLimitRow>(rows: readonly T[], selected: string): readonly T[] {
  if (selected === "all") return rows;
  return rows.filter(row => {
    const cents = adminLoanLimitCents(row.creditLimit);
    return selected === "unknown" ? cents === null : cents !== null && String(cents) === selected;
  });
}

// One group for each actual credit limit. Keep invalid/missing entries visible
// in a separate group instead of silently treating them as zero or dropping them.
export type AdminLoanLimitGroup<T> = { key: string; cents: number | null; rows: T[] };
export function groupAdminLoanClientsByLimit<T extends AdminLoanLimitRow>(rows: readonly T[]): AdminLoanLimitGroup<T>[] {
  const groups = new Map<string, AdminLoanLimitGroup<T>>();
  for (const row of rows) {
    const cents = adminLoanLimitCents(row.creditLimit);
    const key = cents === null ? "unknown" : String(cents);
    let group = groups.get(key);
    if (!group) {
      group = { key, cents, rows: [] };
      groups.set(key, group);
    }
    group.rows.push(row);
  }
  return [...groups.values()].sort((a,b) => a.cents === null ? (b.cents === null ? 0 : 1) : b.cents === null ? -1 : a.cents - b.cents);
}
