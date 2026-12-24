export type FinanceDestinationKind = "cpf" | "cnpj" | "email" | "phone" | "random";
export type FinanceDestinationView = {
  revision: string | null;
  candidate: { kind: FinanceDestinationKind; maskedKey: string; savedAt: string } | null;
  storageIssue: "candidate_unreadable" | null;
  bankVerified: false;
  payoutEnabled: false;
};
export type FinanceDestinationChange =
  | { action: "save"; expectedRevision: string | null; kind: FinanceDestinationKind; key: string }
  | { action: "remove"; expectedRevision: string | null };
