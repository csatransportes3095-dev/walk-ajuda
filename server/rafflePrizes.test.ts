import { describe, it, expect } from "vitest";
import { normalizePrizeDescriptions, readPrizeDescriptions, readPrizeWinners, publicPrizeWinners, selectDistinctPrizeEntries } from "../shared/rafflePrizes";
describe("múltiplos prêmios", () => {
  it("mantém o prêmio único legado", () => {
    expect(readPrizeDescriptions({})).toEqual([""]);
    expect(readPrizeWinners({ winnerNumber: 8, winnerName: "Exemplo", prizeStatus: "paid" })).toMatchObject([{ rank: 1, number: 8, status: "paid" }]);
  });
  it("valida quantidade e descrições", () => {
    expect(normalizePrizeDescriptions([" A ", "B", "C"])).toEqual(["A", "B", "C"]);
    expect(normalizePrizeDescriptions(Array(100).fill("Prêmio"))).toHaveLength(100);
    expect(() => normalizePrizeDescriptions([])).toThrow();
    expect(() => normalizePrizeDescriptions(["A", " "])).toThrow();
    expect(() => normalizePrizeDescriptions(Array(101).fill("Prêmio"))).toThrow();
  });
  it("sorteia sem repetição de números mesmo com entradas duplicadas", () => {
    const entries = [{ number: 7 }, { number: 7 }, { number: 9 }, { number: 10 }];
    expect(selectDistinctPrizeEntries(entries, 3, () => 0)?.map(e => e.number)).toEqual([7,9,10]);
    expect(entries).toHaveLength(4);
  });
  it("não realiza sorteio parcial", () => {
    expect(selectDistinctPrizeEntries([{ number: 7 }, { number: 7 }], 2, () => { throw new Error("não deveria sortear"); })).toBeNull();
  });
  it("não expõe telefone, e-mail ou status na lista pública", () => {
    const row = { prizeWinnersJson: JSON.stringify([
      { rank: 1, number: 7, description: "A", name: "Pessoa A", phone: "000", email: null, photoUrl: null, status: "paid" },
      { rank: 2, number: 9, description: "B", name: "Pessoa B", phone: "000", email: null, photoUrl: null, status: "awaiting_contact" },
    ]) };
    expect(readPrizeWinners(row)).toHaveLength(2);
    expect(publicPrizeWinners(row)).toEqual([
      { rank: 1, prizeDescription: "A", winnerNumber: 7, winnerName: "Pessoa A", winnerProfilePhotoUrl: null },
      { rank: 2, prizeDescription: "B", winnerNumber: 9, winnerName: "Pessoa B", winnerProfilePhotoUrl: null },
    ]);
  });
  it("rejeita resultados com números repetidos", () => {
    const winner = { rank: 1, number: 7, description: "A", name: "Pessoa A", phone: "", status: "awaiting_contact" };
    expect(() => readPrizeWinners({ prizeWinnersJson: JSON.stringify([winner, { ...winner, rank: 2 }]) })).toThrow();
  });
});
