export const MERCOSUL_PLATE_PATTERN = /^[A-Z]{3}[0-9][A-J][0-9]{2}$/;
const MERCOSUL_CHARACTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const MERCOSUL_RESTRICTED_CHARACTERS = "ABCDEFGHIJ";
const DIGITS = "0123456789";

export type PlateSimulationMode = "one" | "two" | "one_then_two";
export type PlateYearFilter = {
  yearMode: "any" | "specific" | "range";
  yearFrom: number | null;
  yearTo: number | null;
};

export function normalizePlate(value: string): string {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function isValidMercosulPlate(value: string): boolean {
  return MERCOSUL_PLATE_PATTERN.test(normalizePlate(value));
}

export function normalizeVehicleModel(value: string): string {
  return value.normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function vehicleModelMatches(desiredModel: string, candidateModel: string): boolean {
  const desiredTokens = normalizeVehicleModel(desiredModel).split(" ").filter(Boolean);
  const candidateTokens = new Set(normalizeVehicleModel(candidateModel).split(" ").filter(Boolean));
  return desiredTokens.length > 0 && desiredTokens.every((token) => candidateTokens.has(token));
}

export function vehicleYearMatches(year: number, filter: PlateYearFilter): boolean {
  if (filter.yearMode === "any") return true;
  if (filter.yearFrom === null || filter.yearTo === null) return false;
  if (filter.yearMode === "specific") return year === filter.yearFrom;
  return year >= filter.yearFrom && year <= filter.yearTo;
}

export function matchesPlateLot(
  candidate: { model: string; year: number },
  lot: { desiredModel: string } & PlateYearFilter,
): boolean {
  return vehicleModelMatches(lot.desiredModel, candidate.model) && vehicleYearMatches(candidate.year, lot);
}

export function plateDifferenceCount(reference: string, candidate: string): number | null {
  const normalizedReference = normalizePlate(reference);
  const normalizedCandidate = normalizePlate(candidate);
  if (!MERCOSUL_PLATE_PATTERN.test(normalizedReference) || !MERCOSUL_PLATE_PATTERN.test(normalizedCandidate)) return null;
  let differences = 0;
  for (let index = 0; index < normalizedReference.length; index += 1) {
    if (normalizedReference[index] !== normalizedCandidate[index]) differences += 1;
  }
  return differences;
}

export function hasSequentialFinalDigits(plate: string): boolean {
  const normalized = normalizePlate(plate);
  if (!MERCOSUL_PLATE_PATTERN.test(normalized)) return false;
  return Math.abs(Number(normalized[5]) - Number(normalized[6])) === 1;
}

export function generatePlateVariants(reference: string, mode: PlateSimulationMode) {
  const normalized = normalizePlate(reference);
  if (!MERCOSUL_PLATE_PATTERN.test(normalized)) {
    throw new Error("Informe uma placa matriz Mercosul válida no formato LLLNLNN.");
  }

  const choices = [
    MERCOSUL_CHARACTERS,
    MERCOSUL_CHARACTERS,
    MERCOSUL_CHARACTERS,
    DIGITS,
    MERCOSUL_RESTRICTED_CHARACTERS,
    DIGITS,
    DIGITS,
  ];
  const variants: Array<{ plate: string; differenceCount: 1 | 2 }> = [];
  const append = (changes: Array<{ position: number; character: string }>, differenceCount: 1 | 2) => {
    const characters = normalized.split("");
    for (const change of changes) characters[change.position] = change.character;
    variants.push({ plate: characters.join(""), differenceCount });
  };

  if (mode !== "two") {
    for (let position = 0; position < choices.length; position += 1) {
      for (const character of choices[position]) {
        if (character !== normalized[position]) append([{ position, character }], 1);
      }
    }
  }

  if (mode !== "one") {
    for (let firstPosition = 0; firstPosition < choices.length; firstPosition += 1) {
      for (let secondPosition = firstPosition + 1; secondPosition < choices.length; secondPosition += 1) {
        for (const firstCharacter of choices[firstPosition]) {
          if (firstCharacter === normalized[firstPosition]) continue;
          for (const secondCharacter of choices[secondPosition]) {
            if (secondCharacter === normalized[secondPosition]) continue;
            append([
              { position: firstPosition, character: firstCharacter },
              { position: secondPosition, character: secondCharacter },
            ], 2);
          }
        }
      }
    }
  }

  return variants;
}

export function parsePlateTitle(title: string) {
  const match = title.match(/(?:^|\b)placa\s+(.+?)\s*[-–—]\s*(.+?)\s+((?:18|19|20|21)\d{2})(?:\s*\||$)/i);
  if (!match) return null;

  const plate = normalizePlate(match[1]);
  const model = match[2].trim();
  const year = Number(match[3]);
  if (!MERCOSUL_PLATE_PATTERN.test(plate) || !normalizeVehicleModel(model) || year < 1886 || year > 2100) return null;
  return { plate, model, modelNormalized: normalizeVehicleModel(model), year };
}
