# H2 Finance: cadastro local de destinatário Pix

Base: PR #961. Independente da PR #962, que contém o laboratório de prévia e conciliação.

No ADM autenticado, Controle Financeiro > ValidraPay > Destinatário Pix, escolher tipo de chave, digitar e confirmar. O cadastro é um **candidato não validado**, não uma autorização de saída. Nenhum request é enviado à ValidraPay. Não há endpoint de prévia, ordem, agendamento ou ativação de saque nesta alteração.

A rota de leitura retorna somente tipo, chave mascarada, revisão e horário da gravação. POST exige JWT admin, origem permitida, cabeçalho de controle e JSON estrito. A chave completa não é devolvida ou guardada em estado de query. O servidor usa AES-256-GCM, nonce aleatório e chave derivada com HKDF e domínio distinto do JWT. Reutiliza o segredo administrativo existente como material de derivação sem alterar credenciais. Rotação desse segredo torna o cadastro anterior ilegível: permanece bloqueado, deve ser recadastrado. Nunca guardar o segredo ou chave real no código, logs ou GitHub.

Tabela isolada criada sob demanda. Revisões e trava transacional evitam que uma sessão antiga sobrescreva outra. Remoção conserva a revisão, não a chave. O módulo não consulta dados de outros clientes e não muda checkout, notificações, banco de dados de pagamentos ou a configuração de ambiente antiga. A política de backup/retenção da nova tabela deve ser revisada antes do deploy; restaurar uma cópia nunca habilita pagamentos.

Formato local não comprova existência, titularidade, limites ou autorização. Não interpretar o fim da carência como mandato. Em etapa separada, confirmar o sandbox oficial e integrar apenas a prévia com consentimento autenticado, reconciliação e autorização efetiva. Saques automáticos continuam estruturalmente desativados.


## Consulta oficial de destinatário (etapa seguinte ao cadastro local)

Esta PR acrescenta somente a prévia oficial de Pix da ValidraPay, no botão "Validar destinatário Pix". O POST interno aceita apenas a revisão do cadastro; a chave é recuperada e decifrada no servidor. O cliente chama exclusivamente https://app.validrapay.com/v1/payouts/preview, com chave financeira existente, HMAC, idempotência e valor fixo de referência R$ 5,00. Não é uma ordem de pagamento, não há envio, rotina agendada, nova credencial ou ativação. Não há fallback para chave de cobrança. O valor de referência respeita o mínimo documentado; o provedor pode recusar a prévia em razão da carência, disponibilidade, permissão ou destino.

A consulta é manual. A tabela isolada de controle serializa pedidos entre sessões e servidores, limita a uma chamada a cada cinco minutos, respeita Retry-After e o prazo de carência retornado, e conserva a mesma chave idempotente nas tentativas incertas da mesma revisão e credencial, dentro da janela de 72 horas. Não há retentativa automática. Uma alteração do destinatário invalida resultados em trânsito. A tabela contém metadados do controle, não chave Pix nem dados do recebedor. Nenhum identificador oficial de prévia é enviado ao navegador ou persistido.

A tela mostra nome, documento mascarado, instituição, classificação própria/terceiro relativa à titular da Conta, tarifa, total, verificações e validade de uma resposta oficial bem formada. A prévia é temporária e não constitui confirmação persistente, mandato, prova de saldo nem autorização de saque. Os resultados são mantidos apenas na memória da tela até expiração, recarga ou troca do cadastro. O cadastro original continua protegido; as transferências automáticas permanecem desativadas. A eventual classificação de terceiro deve ser tratada conforme autorização da titular e regras do provedor, sem contornar restrições.

Testes usam respostas sintéticas e MySQL descartável; nenhum request real será disparado por CI. Contrato público: https://app.validrapay.com/docs/api, consultado em 24/12/2026. Testar a operação real somente após revisão, deploy autorizado e clique explícito do ADM. Homologação do saque em sandbox permanece independente.


## Envio manual pelo portal autenticado — valor escolhido

A prévia existente permite escolher o valor de R$5,00 a R$1.000,00 em centavos inteiros, mantendo R$5,00 como padrão para clientes antigos. A chave permanece exclusivamente no servidor. O gate existente mantém a espera de cinco minutos e a idempotência por revisão, credencial e valor; o formato antigo de operação representa somente R$5,00. Não há nova tabela nem migração. Respostas com valor divergente são descartadas. Mudar valor ou revisão invalida a prévia exibida.

O link para https://app.validrapay.com/painel/enviar não envia parâmetros, chave, valores, identificadores de prévia ou ordens. A operação real continua sendo iniciada e confirmada exclusivamente no portal autenticado da instituição. A permissão da API, a prévia e o histórico não comprovam mandato do titular; a disponibilidade de representante não é saldo institucional. O H2 não envia Pix diretamente, não contorna o autenticador, não modifica credenciais ou limites, e não ativa transferências automáticas. O contrato de envio direto e a homologação continuam separados, conforme issue #980.


## Prontidão da automação no ADM (sem execução)

O ADM agora cruza o snapshot já consultado pelo módulo financeiro com a prévia temporária do valor escolhido. A avaliação informa a distância da meta de R$100,00, atualidade da leitura, escopos, revisão do destinatário, limites, tarifa, disponibilidade, saldo institucional e pendências visíveis do histórico. Nenhuma chamada adicional, tabela, credencial, configuração, rotina de envio ou ordem de pagamento é criada. O motor informativo não é uma trava de servidor para execução real: não existe execução real neste módulo, e `payoutEnabled` permanece falso em qualquer cenário. A ausência de pendências na página recente não constitui conciliação completa. Autorização e homologação continuam explicitamente bloqueantes até confirmação efetiva. O monitor e seu alerta de meta existentes permanecem intactos.
