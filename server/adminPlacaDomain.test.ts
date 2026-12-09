import { describe, expect, it } from "vitest";
import {
  generatePlateVariants,
  hasSequentialFinalDigits,
  isValidMercosulPlate,
  matchesPlateLot,
  normalizePlate,
  normalizeVehicleModel,
  parsePlateTitle,
  plateDifferenceCount,
} from "./adminPlacaDomain";

describe("admin plate domain", () => {
  it("generates the exact deterministic Mercosul variant counts without duplicates or the matrix plate", () => {
    const one = generatePlateVariants("abc-1d23", "one");
    const two = generatePlateVariants("ABC1D23", "two");
    const combined = generatePlateVariants("ABC1D23", "one_then_two");

    expect(one).toHaveLength(111);
    expect(two).toHaveLength(5061);
    expect(combined).toHaveLength(5172);
    expect(combined.slice(0, one.length)).toEqual(one);
    expect(combined.slice(one.length)).toEqual(two);
    expect(new Set(combined.map(({ plate }) => plate)).size).toBe(combined.length);
    expect(combined.some(({ plate }) => plate === "ABC1D23")).toBe(false);
    expect(combined.every(({ plate }) => isValidMercosulPlate(plate))).toBe(true);
    expect(combined.filter(({ differenceCount }) => differenceCount === 1)).toHaveLength(111);
    expect(combined.filter(({ differenceCount }) => differenceCount === 2)).toHaveLength(5061);
  });

  it("enforces the restricted fifth-position alphabet and normalizes plates", () => {
    expect(normalizePlate(" abc-1d23 ")).toBe("ABC1D23");
    expect(isValidMercosulPlate("ABC1J23")).toBe(true);
    expect(isValidMercosulPlate("ABC1K23")).toBe(false);
    expect(() => generatePlateVariants("ABC1K23", "one")).toThrow(/LLLNLNN/);
  });

  it("normalizes model names and matches whole model tokens and year filters", () => {
    expect(normalizeVehicleModel("Toyota Corolla XEi")).toBe("TOYOTA COROLLA XEI");
    expect(matchesPlateLot(
      { model: "Toyota Corolla XEi", year: 2022 },
      { desiredModel: "Corolla", yearMode: "range", yearFrom: 2020, yearTo: 2024 },
    )).toBe(true);
    expect(matchesPlateLot(
      { model: "Toyota Corolla", year: 2022 },
      { desiredModel: "Corolla XEi", yearMode: "any", yearFrom: null, yearTo: null },
    )).toBe(false);
    expect(matchesPlateLot(
      { model: "Toyota Corolla", year: 2025 },
      { desiredModel: "Corolla", yearMode: "specific", yearFrom: 2022, yearTo: 2022 },
    )).toBe(false);
    expect(plateDifferenceCount("ABC1D23", "ABC1D24")).toBe(1);
    expect(plateDifferenceCount("ABC1D23", "ABD1D24")).toBe(2);
    expect(hasSequentialFinalDigits("ABC1D12")).toBe(true);
    expect(hasSequentialFinalDigits("ABC1D13")).toBe(false);
  });

  it("parses only the requested title fields and rejects malformed titles", () => {
    expect(parsePlateTitle("Placa ABC1D23 - Toyota Corolla XEi 2022 | Dados da Placa")).toMatchObject({
      plate: "ABC1D23",
      model: "Toyota Corolla XEi",
      year: 2022,
    });
    expect(parsePlateTitle("Dados do veículo ABC1D23 - Toyota Corolla 2022")).toBeNull();
    expect(parsePlateTitle("Placa ABC1K23 - Toyota Corolla 2022 | Dados da Placa")).toBeNull();
  });
});
