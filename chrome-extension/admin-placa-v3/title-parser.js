const PLATE_PATTERN = /^[A-Z]{3}[0-9][A-J][0-9]{2}$/;

export function normalizePlate(value) {
  return String(value || "").normalize("NFD").replace(/\p{Diacritic}/gu, "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function normalizeModel(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function parsePlateTitle(title) {
  const match = String(title || "").match(/(?:^|\b)placa\s+(.+?)\s*[-–—]\s*(.+?)\s+((?:18|19|20|21)\d{2})(?:\s*\||$)/i);
  if (!match) return null;

  const plate = normalizePlate(match[1]);
  const model = match[2].trim();
  const year = Number(match[3]);
  if (!PLATE_PATTERN.test(plate) || !normalizeModel(model) || year < 1886 || year > 2100) return null;
  return { plate, model, year };
}

export function candidateMatchesFilters(candidate, filters) {
  const desired = normalizeModel(filters.model);
  const candidateTokens = new Set(normalizeModel(candidate.model).split(" ").filter(Boolean));
  const modelMatches = desired.length > 0 && desired.split(" ").filter(Boolean).every((token) => candidateTokens.has(token));
  const yearMatches = filters.yearMode === "any" ||
    (filters.yearMode === "specific" && candidate.year === Number(filters.yearFrom)) ||
    (filters.yearMode === "range" && candidate.year >= Number(filters.yearFrom) && candidate.year <= Number(filters.yearTo));
  return { matches: modelMatches && yearMatches, modelMatches, yearMatches };
}
