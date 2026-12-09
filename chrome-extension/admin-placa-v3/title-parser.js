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
  const candidate = extractVehicleResult(title);
  if (!candidate) return null;
  return {
    plate: candidate.plate,
    model: [candidate.make, candidate.model].filter(Boolean).join(" "),
    year: candidate.year,
  };
}

export function extractVehicleResult(title) {
  const value = String(title || "");
  const labeled = value.match(/(?:^|\b)placa\s+(.+?)\s*[-–—]\s*marca\s*[:\-]?\s*(.+?)\s*[-–—]\s*modelo\s*[:\-]?\s*(.+?)\s*[-–—|]\s*ano\s*[:\-]?\s*((?:18|19|20|21)\d{2})(?:\s*\||$)/i);
  const generic = labeled ? null : value.match(/(?:^|\b)placa\s+(.+?)\s*[-–—]\s*(.+?)\s+((?:18|19|20|21)\d{2})(?:\s*\||$)/i);
  const match = labeled || generic;
  if (!match) return null;

  const plate = normalizePlate(match[1]);
  const make = labeled ? match[2].trim() : null;
  const model = (labeled ? match[3] : match[2]).trim();
  const year = Number(labeled ? match[4] : match[3]);
  if (!PLATE_PATTERN.test(plate) || !normalizeModel(model) ||
      (make !== null && !normalizeModel(make)) || year < 1886 || year > 2100) return null;
  return { plate, make, model, year };
}

export function candidateMatchesFilters(candidate, filters) {
  const desired = normalizeModel(filters.model);
  const candidateTokens = new Set(normalizeModel([candidate.make, candidate.model].filter(Boolean).join(" ")).split(" ").filter(Boolean));
  const modelMatches = desired.length > 0 && desired.split(" ").filter(Boolean).every((token) => candidateTokens.has(token));
  const yearMatches = filters.yearMode === "any" ||
    (filters.yearMode === "specific" && candidate.year === Number(filters.yearFrom)) ||
    (filters.yearMode === "range" && candidate.year >= Number(filters.yearFrom) && candidate.year <= Number(filters.yearTo));
  return { matches: modelMatches && yearMatches, modelMatches, yearMatches };
}
