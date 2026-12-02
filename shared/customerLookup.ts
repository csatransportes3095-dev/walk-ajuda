/** Shared lookup rules. Never strip the DDD or compare arbitrary suffixes. */
export function identityDigits(value: unknown): string {
  return String(value ?? "").replace(/\D/g, "");
}
export function normalizeIdentityPhone(value: unknown): string {
  let phone = identityDigits(value);
  if ((phone.length === 12 || phone.length === 13) && phone.startsWith("55")) phone = phone.slice(2);
  return /^\d{10,11}$/.test(phone) ? phone : "";
}
export function phoneIdentityVariants(value: unknown): string[] {
  const phone = normalizeIdentityPhone(value);
  if (!phone) return [];
  const variants = [phone];
  // Legacy Brazilian mobile numbers may lack the ninth digit. Preserve the DDD.
  if (/^\d{2}9[6-9]\d{7}$/.test(phone)) variants.push(phone.slice(0, 2) + phone.slice(3));
  if (/^\d{2}[6-9]\d{7}$/.test(phone)) variants.push(phone.slice(0, 2) + "9" + phone.slice(2));
  return variants;
}
export function sameIdentityPhone(a: unknown, b: unknown): boolean {
  const left = normalizeIdentityPhone(a);
  return !!left && phoneIdentityVariants(b).includes(left);
}
type Identity = { phone?: string | null; cpf?: string | null; email?: string | null };
export function identityConflictFields(candidate: Identity, requested: Identity): ("phone" | "cpf" | "email")[] {
  const fields: ("phone" | "cpf" | "email")[] = [];
  if (sameIdentityPhone(candidate.phone, requested.phone)) fields.push("phone");
  const cpf = identityDigits(requested.cpf);
  if (cpf.length === 11 && identityDigits(candidate.cpf) === cpf) fields.push("cpf");
  const email = String(requested.email ?? "").trim().toLowerCase();
  if (/^\S+@\S+\.\S+$/.test(email) && String(candidate.email ?? "").trim().toLowerCase() === email) fields.push("email");
  return fields;
}
type Searchable = Identity & {
  name?: string | null; city?: string | null; referredBy?: string | null;
  referredByPhone?: string | null; customerNumber?: number | null;
  orderNumber?: number | null; normalizedEmail?: string | null;
};
export function matchesAdminCustomerSearch(customer: Searchable, query: string): boolean {
  const raw = query.trim();
  if (!raw) return true;
  const term = raw.toLowerCase();
  if (raw.includes("@")) return [customer.email, customer.normalizedEmail].some(value =>
    String(value ?? "").toLowerCase().replace(/\s+/g, "").includes(term.replace(/\s+/g, "")));
  if (raw.startsWith("#")) return customer.orderNumber != null && String(customer.orderNumber) === raw.slice(1);
  if (raw.startsWith("*")) return customer.customerNumber != null && String(customer.customerNumber) === raw.slice(1);
  const digits = identityDigits(raw);
  const cpf = identityDigits(customer.cpf);
  const phone = identityDigits(customer.phone);
  if (digits && /^[\d\s().+-]+$/.test(raw)) {
    if (/^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(raw)) return cpf === digits;
    const codeMatch = /^\d+$/.test(raw) && (
      (customer.customerNumber != null && String(customer.customerNumber) === raw) ||
      (customer.orderNumber != null && String(customer.orderNumber) === raw));
    const phoneMatch = digits.length >= 10 ? sameIdentityPhone(customer.phone, raw) : !!phone && phone.includes(digits);
    // A full CPF must match exactly, including leading zeros.
    const cpfMatch = digits.length === 11 ? cpf === digits : digits.length >= 3 && digits.length < 10 && !!cpf && cpf.includes(digits);
    return codeMatch || phoneMatch || cpfMatch;
  }
  return [customer.name, customer.phone, customer.email, customer.city, customer.referredBy, customer.referredByPhone]
    .some(value => String(value ?? "").toLowerCase().includes(term));
}
