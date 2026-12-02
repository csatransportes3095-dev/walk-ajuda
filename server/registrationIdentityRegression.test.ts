import { describe, expect, it } from "vitest";
import { sameIdentityPhone, phoneIdentityVariants, identityConflictFields, matchesAdminCustomerSearch } from "../shared/customerLookup";

describe("canonical registration identity", () => {
  it("keeps DDD and accepts only legitimate legacy mobile variations", () => {
    expect(sameIdentityPhone("+55 (21) 98765-4321", "21987654321")).toBe(true);
    expect(sameIdentityPhone("21987654321", "2187654321")).toBe(true);
    expect(sameIdentityPhone("2187654321", "21987654321")).toBe(true);
    expect(sameIdentityPhone("21987654321", "1987654321")).toBe(false);
    expect(sameIdentityPhone("21987654321", "11987654321")).toBe(false);
    expect(sameIdentityPhone("21987654321", "987654321")).toBe(false);
    expect(sameIdentityPhone("21912345678", "2112345678")).toBe(false);
    expect(phoneIdentityVariants("")).toEqual([]);
  });
  it("distinguishes conflicts and still prevents actual duplicates", () => {
    const existing = { phone: "21987654321", cpf: "529.982.247-25", email: "TESTE@example.com" };
    expect(identityConflictFields(existing, { phone: "1987654321" })).toEqual([]);
    expect(identityConflictFields(existing, { cpf: "52998224725" })).toEqual(["cpf"]);
    expect(identityConflictFields(existing, { email: " teste@example.com " })).toEqual(["email"]);
    expect(identityConflictFields(existing, { phone: "(21) 98765-4321" })).toEqual(["phone"]);
  });
});
describe("ADM customer lookup", () => {
  const customer = { name: "CLIENTE TESTE", phone: "+55 (21) 98765-4321", cpf: "012.345.678-90", normalizedEmail: "LEGACY@example.com", customerNumber: 42, orderNumber: 50 };
  it("finds CPF with or without punctuation and keeps leading zeros", () => {
    expect(matchesAdminCustomerSearch(customer, "01234567890")).toBe(true);
    expect(matchesAdminCustomerSearch(customer, "012.345.678-90")).toBe(true);
    expect(matchesAdminCustomerSearch(customer, "01234567891")).toBe(false);
  });
  it("finds phone with or without masking, and keeps all existing search modes", () => {
    expect(matchesAdminCustomerSearch(customer, "21987654321")).toBe(true);
    expect(matchesAdminCustomerSearch(customer, "11987654321")).toBe(false);
    expect(matchesAdminCustomerSearch(customer, "legacy@example.com")).toBe(true);
    expect(matchesAdminCustomerSearch(customer, "cliente")).toBe(true);
    expect(matchesAdminCustomerSearch(customer, "#50")).toBe(true);
    expect(matchesAdminCustomerSearch(customer, "*42")).toBe(true);
    expect(matchesAdminCustomerSearch(customer, "inexistente")).toBe(false);
  });
});
