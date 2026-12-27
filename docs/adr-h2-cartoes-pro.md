# ADR — H2 Cartões PRO / núcleo de inteligência (27/12/2026)

**Autoridade:** proprietário do H2 Colombiano. Escopo autorizado na conversa: especializar /cartoes em cartões, limites, faturas e planejamento de compras; manter gestor de gastos e H2 Finance separados. Base de produção: 91bbbced5deba8503f4b409614d92fd22f1b9cb2.

## Decisão
- Evolução incremental da interface, usando somente o contrato tRPC de cartões já existente. Sem dependências novas, banco, API pública, autenticação, billing, infraestrutura ou serviço externo.
- Motor puro de planejamento com centavos inteiros, datas civis de São Paulo, faturas deduplicadas por ID persistente, alerta de saldo vencido residual, distinção de baixa histórica/revisão e dados ausentes. Divergência de snapshots fica sinalizada, sem alteração dos registros. Não comparar o total pago ao saldo residual para ocultar atraso.
- Comparação por limite registrado e prazo estimado, excluindo cartões em atraso ou com dados a conferir da indicação principal. O calendário reaproveita datas persistidas; estimativas seguem a regra vigente de referência mensal. Simulação não cria compra nem registra pagamento. Projeção utiliza faturas cadastradas e não inventa receita, juros ou extratos futuros.
- Tela principal premium responsiva, privacidade visual, busca, ordenação, links existentes de detalhes/despesas/mercado/planilha e cadastro. Preserva o fluxo de autenticação e os procedimentos existentes. A privacidade apenas mascara a tela principal; não é controle de acesso.
- O motor existente de parcelas, baixas retroativas, SQL, transações e migrações permanece inalterado por exigência de gate explícito. Os centavos exatos valem para simulações novas; não se promete que as gravações antigas ou novas do backend estejam corrigidas. Limites de cálculo: 1–48 parcelas e compra de hoje a um ano; datas estimadas não equivalem à confirmação bancária.
- Não introduzir benefícios, Open Finance, IA/OCR externa, WhatsApp ou permissões compartilhadas sem definição de contratos, consentimento, custo e aprovação explícita. Detectores de cobranças e benefícios, modernização das demais telas e importação de faturas permanecem em backlog, sem botões fictícios.

## Validação e rollback
- Testes unitários focados: `pnpm exec vitest run server/cardPlanning.test.ts server/cartaoInstallmentSchedule.test.ts server/cartaoRetroactivePurchase.test.ts`. Build: `pnpm build`. A revisão visual autenticada deve verificar viewport de 320/360/390/768/1280px, teclado, valores longos, falha de rede, zero cartões, alertas e navegação. Os testes não substituem revisão de dados reais.
- Não há alteração de schema, migrations ou permissões. Rollback: reverter esta PR ou restaurar o SHA de produção anterior, após confirmar compatibilidade e autorização de deploy; nenhuma reversão de registro financeiro necessária por este diff.
- Não modificar /gastos, ValidraPay, checkout, H2 Finance ou serviços Render. Não fazer merge/deploy nesta etapa sem autorização específica.

- Complemento: acesso direto às três ferramentas, projeção com saldo anterior explícito, soma de vencimentos no mesmo dia e radar de coincidências exatas em lançamentos avulsos de um cartão. Radar não declara fraude nem realiza exclusões/estornos. Não considera parcelas como duplicidades. Ainda não detecta cobranças recorrentes externas ou estornos ausentes sem dados bancários.

- Revisão complementar: exibe o total de baixas históricas separado do saldo registrado, sinaliza fatura a conferir em vez de quitada, inclui o melhor dia decorrente do fechamento no último dia do mês anterior e não destaca simulações com ciclos repetidos em meses curtos (a regra de gravação existente não foi alterada). Teste Playwright temporário no CI já usado pelo projeto, com cinco viewports, dados sintéticos, requisições externas bloqueadas e nenhuma mutação. Capturas são artefatos de QA, não imagens de produção autenticada. Sem nova dependência no package.json/lockfile, sem mudança no Render, schema, permissões de clientes ou regras de pagamentos.

- Run 52057726466: 26/26 testes Vitest passaram; Chromium parou ao localizar o campo Parcelamento no primeiro viewport. Nome acessível explícito e seleção por role combobox, com asserção do valor 6. Mantém todas as verificações de navegador; nova execução necessária. Nenhuma mudança de contratos ou dados.
