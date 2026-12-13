/** Admin-only search. CPF and telephone are deliberately different search modes. */
type SearchableCustomer = {
  name?: string | null;
  phone?: string | null;
  cpf?: string | null;
  email?: string | null;
  normalizedEmail?: string | null;
  city?: string | null;
  referredBy?: string | null;
  referredByPhone?: string | null;
  customerNumber?: number | null;
  orderNumber?: number | null;
};

const digits = (value: unknown) => String(value ?? "").replace(/\D/g, "");

function domesticPhone(value: unknown) {
  const number = digits(value);
  return (number.length === 12 || number.length === 13) && number.startsWith("55")
    ? number.slice(2)
    : number;
}

/** Do not validate the CPF check digits here: ADM must also locate malformed legacy records. */
export function matchesAdminCpf(customer: SearchableCustomer, query: string): boolean {
  const requested = digits(query);
  return requested.length === 11 && digits(customer.cpf) === requested;
}

export function matchesAdminPhone(customerPhone: unknown, query: string): boolean {
  const requested = domesticPhone(query);
  const stored = domesticPhone(customerPhone);
  if (!requested || !stored || !/^\d{10,11}$/.test(stored)) return false;
  if (requested.length < 10) return stored.includes(requested);
  if (requested.length > 11) return false;
  if (requested === stored) return true;
  // Legacy mobile number with/without the ninth digit; never remove a DDD digit.
  const mobile11 = requested.length === 11 ? requested : stored;
  const mobile10 = requested.length === 10 ? requested : stored;
  return /^\d{2}9[6-9]\d{7}$/.test(mobile11) &&
    /^\d{2}[6-9]\d{7}$/.test(mobile10) &&
    mobile11.slice(0, 2) + mobile11.slice(3) === mobile10;
}

export function matchesAdminGeneralSearch(customer: SearchableCustomer, query: string): boolean {
  const raw = query.trim();
  if (!raw) return true;
  const term = raw.toLowerCase();
  if (raw.includes("@")) {
    const email = term.replace(/\s+/g, "");
    return [customer.email, customer.normalizedEmail].some(value =>
      String(value ?? "").toLowerCase().replace(/\s+/g, "").includes(email));
  }
  if (raw.startsWith("#")) return customer.orderNumber != null && String(customer.orderNumber) === raw.slice(1);
  if (raw.startsWith("*")) return customer.customerNumber != null && String(customer.customerNumber) === raw.slice(1);
  const numeric = digits(raw);
  if (numeric && /^[\d\s()+.-]+$/.test(raw)) {
    const matchesCode = /^\d+$/.test(raw) && (
      (customer.customerNumber != null && String(customer.customerNumber) === raw) ||
      (customer.orderNumber != null && String(customer.orderNumber) === raw)
    );
    return matchesCode || matchesAdminPhone(customer.phone, raw);
  }
  return [customer.name, customer.phone, customer.email, customer.city, customer.referredBy, customer.referredByPhone]
    .some(value => String(value ?? "").toLowerCase().includes(term));
}
