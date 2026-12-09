import { candidateMatchesFilters, parsePlateTitle } from "./title-parser.js";

const connection = document.querySelector("#connection");
const candidateCard = document.querySelector("#candidate");
const feedback = document.querySelector("#feedback");
const sendButton = document.querySelector("#send");
const settingsButton = document.querySelector("#settings");

let candidate = null;
let config = null;

function showCandidate(value, filterResult) {
  candidateCard.hidden = false;
  candidateCard.replaceChildren();
  const plate = document.createElement("strong");
  plate.textContent = value.plate;
  const model = document.createElement("span");
  model.textContent = `${value.model} · ${value.year}`;
  const match = document.createElement("span");
  match.className = filterResult.matches ? "match" : "no-match";
  match.textContent = filterResult.matches
    ? "Corresponde aos filtros memorizados"
    : `Não corresponde: ${!filterResult.modelMatches ? "modelo" : "ano"} fora do filtro`;
  candidateCard.append(plate, model, match);
}

async function initialize() {
  const saved = await chrome.storage.sync.get("adminPlacaConfig");
  config = saved.adminPlacaConfig || null;
  if (!config?.panelUrl || !Number.isInteger(Number(config.lotId)) || Number(config.lotId) < 1) {
    connection.textContent = "Configuração pendente: importe os filtros do painel.";
    feedback.textContent = "Nenhum token administrativo é armazenado pela extensão.";
    return;
  }

  connection.textContent = "Configuração local carregada. Lendo somente o título da aba ativa…";
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  candidate = parsePlateTitle(tab?.title || "");
  if (!candidate) {
    connection.textContent = "Aguardando uma página com título compatível.";
    feedback.textContent = "Formato esperado: Placa [PLACA] - [MODELO] [ANO] | Dados da Placa.";
    return;
  }

  const filterResult = candidateMatchesFilters(candidate, config);
  showCandidate(candidate, filterResult);
  connection.textContent = "Consulta manual identificada. O painel validará os filtros novamente.";
  sendButton.disabled = false;
}

sendButton.addEventListener("click", async () => {
  if (!candidate || !config?.panelUrl) return;
  sendButton.disabled = true;
  try {
    const target = new URL(config.panelUrl);
    if (target.protocol !== "https:" &&
        !(target.protocol === "http:" && ["localhost", "127.0.0.1"].includes(target.hostname))) {
      throw new Error("Configure uma URL HTTPS segura para o painel.");
    }
    target.pathname = "/admin/placa";
    target.search = "";
    target.hash = new URLSearchParams({
      source: "chrome-extension",
      lotId: String(config.lotId),
      plate: candidate.plate,
      model: candidate.model,
      year: String(candidate.year),
    }).toString();
    await chrome.tabs.create({ url: target.toString(), active: true });
    connection.textContent = "Painel aberto. A sessão administrativa fará a validação segura.";
    feedback.textContent = "Nenhuma credencial foi incluída no link.";
  } catch (error) {
    feedback.textContent = error instanceof Error ? error.message : "Não foi possível abrir o painel.";
    sendButton.disabled = false;
  }
});

settingsButton.addEventListener("click", () => chrome.runtime.openOptionsPage());

initialize().catch((error) => {
  connection.textContent = "Falha de comunicação com o navegador.";
  feedback.textContent = error instanceof Error ? error.message : "Reabra a extensão e tente novamente.";
});
