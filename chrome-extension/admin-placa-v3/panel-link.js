export function buildAdminPanelUrl(panelUrl, lotId, candidate) {
  const target = new URL(panelUrl);
  if (target.protocol !== "https:" &&
      !(target.protocol === "http:" && ["localhost", "127.0.0.1"].includes(target.hostname))) {
    throw new Error("Configure uma URL HTTPS segura para o painel.");
  }
  if (!Number.isSafeInteger(Number(lotId)) || Number(lotId) < 1) {
    throw new Error("O lote precisa ter um identificador válido.");
  }

  target.username = "";
  target.password = "";
  target.pathname = "/admin/placa";
  target.search = "";
  target.hash = new URLSearchParams({
    source: "chrome-extension",
    lotId: String(lotId),
    plate: candidate.plate,
    model: candidate.model,
    year: String(candidate.year),
  }).toString();
  return target.toString();
}
