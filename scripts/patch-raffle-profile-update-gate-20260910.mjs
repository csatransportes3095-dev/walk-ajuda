import fs from 'node:fs';

function replaceOnce(source, oldText, newText, label) {
  if (source.includes(newText)) return source;
  const count = source.split(oldText).length - 1;
  if (count !== 1) {
    throw new Error(`[raffle-profile-update-gate] ${label}: esperado 1 bloco, encontrado ${count}`);
  }
  return source.replace(oldText, newText);
}

// BACKEND
const routersFile = 'server/routers.ts';
let routers = fs.readFileSync(routersFile, 'utf8');

if (!routers.includes('profileUpdatePending: profileUpdateState?.pending === true')) {
  routers = replaceOnce(
    routers,
    '        return { exists: !!customer, customer, hasOrders };',
    `        const profileUpdateState = customer ? await getCustomerProfileUpdateState(customer) : null;
        return {
          exists: !!customer,
          customer,
          hasOrders,
          profileUpdatePending: profileUpdateState?.pending === true,
          profileUpdateMissingFields: profileUpdateState?.missingFields || [],
        };`,
    'expor pendencia de atualizacao no checkByPhone',
  );
}

if (!routers.includes('const raffleProfileUpdateState = await getCustomerProfileUpdateState(raffleCustomer);') && routers.includes('const { reserveRaffleEntry } = await import("./db");')) {
  routers = replaceOnce(
    routers,
    '        const { reserveRaffleEntry } = await import("./db");',
    '        const raffleCustomer = await getCustomerByPhone(customerPhone);\n        if (!raffleCustomer) return { success: false, error: "Este número não está cadastrado. O sorteio é exclusivo para clientes cadastrados." };\n        if (Number((raffleCustomer as any).blocked) === 1) return { success: false, error: "Cadastro bloqueado. Fale com o atendimento." };\n        const raffleProfileUpdateState = await getCustomerProfileUpdateState(raffleCustomer);\n        if (raffleProfileUpdateState.pending) return { success: false, error: "Atualização de cadastro necessária. Atualize seu cadastro antes de participar do sorteio." };\n        const { reserveRaffleEntry } = await import("./db");',
    'bloqueio backend compatível com reserva e pagamento',
  );
}

if (!routers.includes('const raffleProfileUpdateState = await getCustomerProfileUpdateState(raffleCustomer);')) {
  routers = replaceOnce(
    routers,
`        const raffle = await getRaffleById(input.raffleId);
        if (!raffle || raffle.status !== "open") return { success: false, error: "Sorteio não está aberto" };
        // Verificar limite de números por pessoa`,
`        const raffle = await getRaffleById(input.raffleId);
        if (!raffle || raffle.status !== "open") return { success: false, error: "Sorteio não está aberto" };

        const raffleCustomer = await getCustomerByPhone(input.customerPhone);
        if (!raffleCustomer) {
          return { success: false, error: "Este número não está cadastrado. O sorteio é exclusivo para clientes cadastrados." };
        }
        if (Number((raffleCustomer as any).blocked) === 1) {
          return { success: false, error: "Cadastro bloqueado. Fale com o atendimento." };
        }
        const raffleProfileUpdateState = await getCustomerProfileUpdateState(raffleCustomer);
        if (raffleProfileUpdateState.pending) {
          return { success: false, error: "Atualização de cadastro necessária. Atualize seu cadastro antes de participar do sorteio." };
        }

        // Verificar limite de números por pessoa`,
    'bloqueio backend antes de reservar numero',
  );
}

fs.writeFileSync(routersFile, routers, 'utf8');

// FRONTEND
const raffleFile = 'client/src/pages/Raffle.tsx';
let raffle = fs.readFileSync(raffleFile, 'utf8');

if (!raffle.includes('AlertTriangle')) {
  const importLine = raffle.split('\n').find(line => line.includes('from "lucide-react"') && line.includes('Gift'));
  if (!importLine) throw new Error('[raffle-profile-update-gate] import lucide do sorteio nao encontrado');
  const updatedImport = importLine.replace(' } from "lucide-react";', ', AlertTriangle } from "lucide-react";');
  raffle = raffle.replace(importLine, updatedImport);
}

if (!raffle.includes('const needsProfileUpdate =')) {
  raffle = replaceOnce(
    raffle,
    '  const isPhoneRegistered = phoneDigits.length === 11 ? (phoneCheckData?.exists ?? null) : null;',
    `  const isPhoneRegistered = phoneDigits.length === 11 ? (phoneCheckData?.exists ?? null) : null;
  const needsProfileUpdate = isPhoneRegistered === true && Boolean((phoneCheckData as any)?.profileUpdatePending);`,
    'estado de cadastro pendente',
  );
}

if (!raffle.includes('const goToUpdateCadastro = () =>')) {
  raffle = replaceOnce(
    raffle,
    '  const handleChooseNumber = async () => {',
    '  const goToUpdateCadastro = () => {\n    const cleanPhone = String(phoneDigits || phone.replace(/\\D/g, ""));\n    if (cleanPhone) localStorage.setItem("customer_update_phone_hint", cleanPhone);\n    sessionStorage.setItem("h2_customer_return_to", "/sorteio");\n    window.location.assign("/atualizarcadastro");\n  };\n\n  const handleChooseNumber = async () => {',
    'atalho para atualizar cadastro no fluxo novo',
  );
}

if (!raffle.includes('if (needsProfileUpdate) {')) {
  raffle = replaceOnce(
    raffle,
    '    if (hasPaymentConfigured && !hasValidCustomerSession) {',
    '    if (needsProfileUpdate) {\n      toast.error("Atualização de cadastro necessária. Atualize seu cadastro antes de participar do sorteio.");\n      return;\n    }\n    if (hasPaymentConfigured && !hasValidCustomerSession) {',
    'bloqueio frontend para cadastro pendente',
  );
}

// Layout novo: mensagem/CTA de atualização no painel lateral.
if (!raffle.includes('ATUALIZAR CADASTRO')) {
  const target = `                {isPhoneRegistered === false && <p className="mt-2 text-xs text-red-300">Telefone não cadastrado no sistema.</p>}
                {isPhoneRegistered === true && <p className="mt-2 text-xs text-emerald-300">Cliente confirmado.</p>}`;
  const replacement = `                {isPhoneRegistered === false && <p className="mt-2 text-xs text-red-300">Telefone não cadastrado no sistema.</p>}
                {needsProfileUpdate && (
                  <div className="mt-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-amber-400" />
                      <div>
                        <p className="text-xs font-black text-amber-300">Atualização de cadastro necessária</p>
                        <p className="mt-1 text-[11px] leading-relaxed text-amber-100/70">Conclua os dados obrigatórios antes de participar.</p>
                        <button type="button" onClick={goToUpdateCadastro} className="mt-2 rounded-lg border border-amber-400/40 bg-amber-400/15 px-3 py-2 text-[11px] font-black text-amber-200">
                          ATUALIZAR CADASTRO
                        </button>
                      </div>
                    </div>
                  </div>
                )}
                {isPhoneRegistered === true && !needsProfileUpdate && <p className="mt-2 text-xs text-emerald-300">Cliente confirmado.</p>}`;
  raffle = replaceOnce(raffle, target, replacement, 'manifesto de atualizacao no layout novo');
}

if (!raffle.includes('submitting || needsProfileUpdate || isPhoneRegistered')) {
  raffle = raffle.replace('submitting || isPhoneRegistered', 'submitting || needsProfileUpdate || isPhoneRegistered');
}

fs.writeFileSync(raffleFile, raffle, 'utf8');

// Atualizar cadastro
const updateFile = 'client/src/pages/AtualizarCadastro.tsx';
let updatePage = fs.readFileSync(updateFile, 'utf8');
if (!updatePage.includes('"/sorteio"')) {
  // Preservar destinos já autorizados por novas funções (/bot etc.).
  // O patch antigo dependia de uma lista literal de rotas e derrubava o build
  // sempre que outra atualização adicionava um caminho seguro.
  const routeLine = updatePage.match(/^  if \(\[([^\r\n]*?)\]\.includes\(raw\)\) return raw;$/m);
  if (!routeLine || !routeLine[1].includes('"/"') || !routeLine[1].includes('"/login"')) {
    throw new Error('[raffle-profile-update-gate] lista segura de retorno não encontrada');
  }
  updatePage = updatePage.replace(
    routeLine[0],
    routeLine[0].replace('].includes(raw)', ', "/sorteio"].includes(raw)'),
  );
}
if (!updatePage.includes('customer_update_phone_hint')) {
  updatePage = replaceOnce(
    updatePage,
    '  const [phone, setPhone] = useState("");',
    `  const [phone, setPhone] = useState(() => {
    if (typeof window === "undefined") return "";
    return formatPhone(localStorage.getItem("customer_update_phone_hint") || "");
  });`,
    'preencher telefone vindo do sorteio',
  );
}
fs.writeFileSync(updateFile, updatePage, 'utf8');

console.log('[raffle-profile-update-gate] OK: compatível com layout novo; cadastro pendente continua bloqueando sorteio no frontend e backend.');
