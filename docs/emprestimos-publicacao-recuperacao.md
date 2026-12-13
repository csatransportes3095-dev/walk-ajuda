# H2 Empréstimos — publicação e recuperação controlada

## Evidências anteriores à última revisão

- Base efetivamente em produção, conferida no Render: 94946450c34fc445dda1929b01ab58d4a1461f60; deploy dep-dc9h7oi9lscs739dljpg; autoDeploy desligado.
- Branch de desenvolvimento: feat/loan-pix-payment-foundation-20261204.
- Validação de referência: https://github.com/csatransportes3095-dev/walk-ajuda/actions/runs/47478528399 (95 testes; 10 cenários Chromium com dados fictícios).
- Capturas: https://github.com/csatransportes3095-dev/walk-ajuda/actions/runs/47478528399/artifacts/15915108147. As 18 capturas ADM foram inspecionadas; o teste monta o componente isolado, não a página administrativa completa em produção.
- Consulta de leitura GET /v1/me executada pelo operador no shell do Render em 05/12/2026: conexão, produção, cobranças habilitadas, permissões, webhook e fingerprint do segredo retornaram true. Não foi emitido PIX real. A verificação não comprova entrega real de webhook ou liquidação.

## Publicação em duas fases

1. Exigir sucesso dos testes do SHA final e revisão do diff em relação à base real de produção. Se a base mudou, integrar e revalidar. Não usar main como base por conveniência.
2. Conferir existência de backup recuperável do banco, schema e privilégios para DDL aditiva de empréstimos, sem executar restauração. Não armazenar segredos ou cópia de dados pessoais no GitHub. Registrar versão atual e nova, horário, operador e referência do backup.
3. Publicar primeiro a versão de segurança com LOAN_AUTOMATIC_READY=false. O modo padrão continua manual; não selecionar automático nem criar cobrança real. Conferir estado da configuração loan_receipt_payment_mode_v1 (ausente/manual), acesso, tela de empréstimos, chave manual, histórico, comprovantes, ADM e logs. Não editar parcelas reais para testar. Não importar/restaurar registros.
4. Somente após a publicação manual ser verificada, preparar uma versão de ativação separada, alterar o gate com testes atualizados e verificar novamente a disponibilidade bancária. Nessa versão, ainda manter o modo persistido manual. Aprovar explicitamente a ativação pelo ADM, com senha interna e verificação GET /me. Monitorar a primeira cobrança legitimamente solicitada; não gerar pagamento artificial em produção.
5. Não afirmar sucesso de recebimento real sem conferir referência, valor, horário bancário e baixa/recibo correspondentes.

## Recuperação antes de existir qualquer cobrança automática

- Manter manual e bloquear novas cobranças. Se a versão manual publicada falhar, retornar à versão anterior conhecida no Render; confirmar health check e acesso de empréstimos.
- Não restaurar banco, apagar tabelas, apagar contratos ou voltar pagamentos reais. Se qualquer tentativa bancária existir, aplicar o procedimento a seguir em vez de rollback de código.

## Recuperação após qualquer emissão automática

1. No ADM, trocar para manual pela senha interna. Confirmar modo registrado. A mudança não apaga a chave manual nem altera contratos.
2. Manter em execução a versão compatível com as tentativas e a conciliação: o worker não depende do modo persistido, mas depende do gate de release. **Não desativar o gate, não voltar para uma versão anterior ao worker e não restaurar snapshot antigo do banco enquanto existirem cobranças/histórico que dependam dele.** Se o serviço cair, recuperar com uma versão compatível que mantenha o worker.
3. A autorização de novo POST é serializada com a troca de modo. Uma requisição autorizada antes da troca ainda pode estar em trânsito; sua tentativa deve permanecer registrada. Não reenviar POST ambíguo; consultar por external ID. O código PIX deixa de ser apresentado no modo manual; um código já copiado pode continuar válido no banco. Não orientar o cliente a pagar novamente uma parcela em conciliação. Não registrar comprovante novo para parcela com tentativa ativa.
4. No ADM, conciliar as tentativas reserved/posting/pending/awaiting_settlement e review, distinguir o valor previsto do liquidado e revisar eventos/anomalias. A liberação depende de encerramento bancário sem pagamento comprovado; falta de resposta não significa não pagamento. Pagamentos confirmados são preservados; divergência não gera segunda baixa nem estorno automático. Notificações são reenviadas pela fila, independentemente da transação financeira.
5. Se o modo manual não resolver o incidente, manter a conciliação e corrigir por nova versão compatível. Só considerar rollback de código com análise de todos os vínculos e evidência de que nenhum pagamento/evento depende da versão que será removida. Preferir correção para frente após existir histórico bancário.
6. Registrar e acompanhar os casos pendentes, sem excluir histórico, até a resolução financeira. Preservar a evidência das operações legítimas.

## Exercício isolado de recuperação

Os testes de armazenamento verificam que a troca para manual impede POST de uma reserva ainda não autorizada e não repete POST ambíguo. Os testes transacionais exercitam a recuperação de pagamento integral e de juros após a troca para manual, com uma nova execução do worker, confirmando baixa única, receita/renovação únicas e preservação de parcelas históricas. O teste estático verifica que a execução da conciliação não depende do modo persistido. Todos usam dados fictícios e banco descartável localhost. A aprovação exige execução do GitHub no commit final. Não foi feito ensaio destrutivo de restauração em produção.
