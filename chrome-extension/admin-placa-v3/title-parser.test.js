import assert from "node:assert/strict";
import test from "node:test";
import { candidateMatchesFilters, extractVehicleResult, normalizeModel, normalizePlate, parsePlateTitle } from "./title-parser.js";

test("parses only plate, model and year from an individual lookup title", () => {
  assert.deepEqual(parsePlateTitle("Placa ABC1D23 - Toyota Corolla XEi 2022 | Dados da Placa"), {
    plate: "ABC1D23",
    model: "Toyota Corolla XEi",
    year: 2022,
  });
  assert.equal(parsePlateTitle("Consulta ABC1D23 - Toyota Corolla 2022"), null);
  assert.equal(parsePlateTitle("Placa ABC1K23 - Toyota Corolla 2022 | Dados da Placa"), null);
});

test("extracts labeled make and model from an individual lookup title", () => {
  const title = "Placa ABC1D23 - Marca: Toyota - Modelo: Corolla XEi - Ano: 2022 | Dados da Placa";
  assert.deepEqual(extractVehicleResult(title), {
    plate: "ABC1D23",
    make: "Toyota",
    model: "Corolla XEi",
    year: 2022,
  });
  assert.deepEqual(parsePlateTitle(title), {
    plate: "ABC1D23",
    model: "Toyota Corolla XEi",
    year: 2022,
  });
});

test("normalizes candidate data and compares only configured model/year filters", () => {
  assert.equal(normalizePlate("abc-1d23"), "ABC1D23");
  assert.equal(normalizeModel("Toyota Corollá XEi"), "TOYOTA COROLLA XEI");
  assert.deepEqual(candidateMatchesFilters(
    { model: "Toyota Corolla XEi", year: 2022 },
    { model: "Corolla", yearMode: "range", yearFrom: 2020, yearTo: 2024 },
  ), { matches: true, modelMatches: true, yearMatches: true });
  assert.deepEqual(candidateMatchesFilters(
    { make: "Toyota", model: "Corolla XEi", year: 2022 },
    { model: "Toyota Corolla", yearMode: "specific", yearFrom: 2022 },
  ), { matches: true, modelMatches: true, yearMatches: true });
});
