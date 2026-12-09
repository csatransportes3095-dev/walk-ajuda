const textarea = document.querySelector("#config-json");
const status = document.querySelector("#status");

function validateConfig(value) {
  if (typeof value !== "object" || value === null) throw new Error("JSON de configuração inválido.");
  const panel = new URL(value.panelUrl);
  if (panel.protocol !== "https:" &&
      !(panel.protocol === "http:" && ["localhost", "127.0.0.1"].includes(panel.hostname))) {
    throw new Error("Use uma URL HTTPS segura para o painel.");
  }
  const lotId = Number(value.lotId);
  if (!Number.isSafeInteger(lotId) || lotId < 1) throw new Error("O lote precisa ter um identificador válido.");
  if (!["any", "specific", "range"].includes(value.yearMode)) throw new Error("Filtro de ano inválido.");
  if (typeof value.model !== "string" || value.model.trim().length === 0 || value.model.length > 140) {
    throw new Error("Modelo inválido.");
  }
  const yearFrom = value.yearFrom === null ? null : Number(value.yearFrom);
  const yearTo = value.yearTo === null ? null : Number(value.yearTo);
  if (value.yearMode !== "any" &&
      (!Number.isInteger(yearFrom) || !Number.isInteger(yearTo) || yearFrom < 1886 || yearTo > 2100 || yearFrom > yearTo)) {
    throw new Error("Informe o intervalo de anos do lote.");
  }
  if (value.yearMode === "specific" && yearFrom !== yearTo) throw new Error("O ano específico deve ser único.");
  return {
    panelUrl: panel.origin,
    lotId,
    model: value.model.trim(),
    yearMode: value.yearMode,
    yearFrom,
    yearTo,
  };
}

document.querySelector("#import").addEventListener("click", async () => {
  try {
    const config = validateConfig(JSON.parse(textarea.value));
    await chrome.storage.sync.set({ adminPlacaConfig: config });
    status.textContent = "Configuração salva no Chrome.";
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "Não foi possível salvar a configuração.";
  }
});

document.querySelector("#clear").addEventListener("click", async () => {
  await chrome.storage.sync.remove("adminPlacaConfig");
  textarea.value = "";
  status.textContent = "Configuração local removida.";
});

chrome.storage.sync.get("adminPlacaConfig").then(({ adminPlacaConfig }) => {
  if (adminPlacaConfig) textarea.value = JSON.stringify(adminPlacaConfig, null, 2);
}).catch(() => {
  status.textContent = "Não foi possível ler o armazenamento sincronizado do Chrome.";
});
