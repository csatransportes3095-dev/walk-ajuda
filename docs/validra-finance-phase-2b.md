# H2 Finance — fase 2B: laboratório de prévias e idempotência

Base: eb6e91b48e2f98721a983b557f7424e473b25d18 (PR #961 LIVE). Contrato consultado em 24/12/2026: https://app.validrapay.com/docs/api, seções Pix enviado, assinatura e prévia.

## Escopo desta PR

- Modelo puro da requisição de prévia oficial: valores decimais de duas casas derivados de centavos, HMAC sobre bytes exatos e chaves idempotentes separadas por operação.
- Validação do esquema da resposta, destinatário, documento mascarado, valor, tarifa, expiração, verificações e confirmação vinculada à prévia completa.
- Simulação de política conservadora: R$100 de disponibilidade, tarifa dentro do total debitável, reserva e teto por ordem, carência, escopos, mandato explícito para representante, destino próprio e saldo institucional independente. O limite do representante não é saldo bancário. O teto diário de R$1.000 no laboratório é uma escolha conservadora local, não uma declaração do limite do representante.
- Diário transacional em MySQL descartável, com IDs únicos, serialização entre workers, uma única ordem não resolvida por vez e bloqueio persistente de resultados ambíguos. Não há liberação automática por expiração.
- Testes com vetor público de assinatura, respostas fictícias, corridas, reabertura de conexões, reuso de prévia, conflito de intenção e limite diário.

## Barreiras estruturais

Não existe cliente HTTP de envio ou de prévia nesta etapa; a função de prévia apenas prepara os bytes e verifica o contrato com dados sintéticos. Não existe chamada à instituição, envio real, rotina agendada, rota do ADM, importação no servidor em execução ou acesso ao banco de produção. Nenhuma variável de produção é lida. O diário recusa banco diferente do fixture local, credenciais diferentes do fixture e execução fora de NODE_ENV=test. O workflow não recebe segredos do provedor. Nenhuma dependência nova.

O identificador de ciclo precisa vir futuramente de um evento de negócio persistente; jamais criar um novo identificador em cada consulta ou retentativa. A chave do provedor tem janela de idempotência documentada de 72h; o diário local não apaga ordens nem libera pendências por essa janela. Um resultado desconhecido exige reconciliação autorizada; não existe caminho de reenvio ou desbloqueio de revisão nesta PR. A confirmação por hash é um vínculo técnico do laboratório, não uma prova de aprovação humana ou mandato.

## Preparação da fase 2C — conciliação persistente de fixtures

O diário não aceita mais um estado de liquidação escolhido diretamente pelo chamador. A reserva vincula o recebedor confirmado (nome, documento mascarado e instituição), o valor e a tarifa; um reconhecimento sintético explícito vincula um ID de envio fictício. A observação posterior deve corresponder à intenção persistida e a esse ID, inclusive depois de reabrir a conexão.

- Observações pendentes mantêm o bloqueio; liquidação simulada requer E2E válido e único. IDs de envio e E2E não podem ser reaproveitados por outra ordem.
- Respostas ausentes, atrasadas, conflitantes, de outro recebedor ou com tarifa diferente exigem revisão. Repetição exata de uma observação válida é idempotente.
- Revisão permanece bloqueada; inclusive uma contradição posterior à liquidação cria bloqueio sem apagar o E2E original. Não há procedimento automático de liberar ou reenviar.
- O reconhecimento é um fixture, não uma resposta autenticada da instituição. Nenhum dos novos métodos foi conectado a uma rota, cliente HTTP ou monitor de produção. A tabela foi ampliada exclusivamente para o MySQL descartável da homologação; uma cópia local antiga do fixture deve ser recriada antes de executar os testes. Não executar essa DDL em produção.

## Homologação externa ainda necessária

1. Solicitar sandbox oficial à ValidraPay (contato@validrapay.com), endereço e instruções de uso. Nunca usar credenciais de produção como substituto.
2. Confirmar mandato efetivo e limites da Conta com o titular; escopo de envio sozinho não comprova mandato. Confirmar carência da chave e tarifa real.
3. Escolher destino de titularidade própria em canal seguro; não registrar chave completa nem credenciais no GitHub, chat ou logs.
4. Criar adaptador separado para prévia oficial, restrito ao host homologado, com autenticação de teste e confirmação humana autenticada de recebedor, documento mascarado e instituição. Sem envio real.
5. Conciliar estados de ordem por identificador oficial e elaborar procedimento de revisão de resultado incerto, testando falhas de rede, reinício e revogação.
6. Somente depois, revisão de segurança e nova autorização expressa para qualquer ativação de produção. Manter o monitor da fase 2A intacto e a transferência automática bloqueada.

As respostas sintéticas não validam uma chave Pix real. Aprovação do CI não equivale a homologação do sandbox, mandato, saldo ou produção.
