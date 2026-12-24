# H2 Finance: cadastro local de destinatário Pix

Base: PR #961. Independente da PR #962, que contém o laboratório de prévia e conciliação.

No ADM autenticado, Controle Financeiro > ValidraPay > Destinatário Pix, escolher tipo de chave, digitar e confirmar. O cadastro é um **candidato não validado**, não uma autorização de saída. Nenhum request é enviado à ValidraPay. Não há endpoint de prévia, ordem, agendamento ou ativação de saque nesta alteração.

A rota de leitura retorna somente tipo, chave mascarada, revisão e horário da gravação. POST exige JWT admin, origem permitida, cabeçalho de controle e JSON estrito. A chave completa não é devolvida ou guardada em estado de query. O servidor usa AES-256-GCM, nonce aleatório e chave derivada com HKDF e domínio distinto do JWT. Reutiliza o segredo administrativo existente como material de derivação sem alterar credenciais. Rotação desse segredo torna o cadastro anterior ilegível: permanece bloqueado, deve ser recadastrado. Nunca guardar o segredo ou chave real no código, logs ou GitHub.

Tabela isolada criada sob demanda. Revisões e trava transacional evitam que uma sessão antiga sobrescreva outra. Remoção conserva a revisão, não a chave. O módulo não consulta dados de outros clientes e não muda checkout, notificações, banco de dados de pagamentos ou a configuração de ambiente antiga. A política de backup/retenção da nova tabela deve ser revisada antes do deploy; restaurar uma cópia nunca habilita pagamentos.

Formato local não comprova existência, titularidade, limites ou autorização. Não interpretar o fim da carência como mandato. Em etapa separada, confirmar o sandbox oficial e integrar apenas a prévia com consentimento autenticado, reconciliação e autorização efetiva. Saques automáticos continuam estruturalmente desativados.
