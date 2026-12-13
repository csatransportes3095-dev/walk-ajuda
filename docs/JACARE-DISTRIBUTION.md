# Jacaré Dourado — distribuição v2 (créditos fictícios)

A distribuição é global e igual para todos nas mesmas condições de custo, reserva e fundo. Não usa identidade, tempo de uso, histórico de perdas, recargas ou resultados anteriores para selecionar ganhadores. Nenhum pagamento ou valor monetário.

Multiplicadores preservados: 1x, 3x, 10x, 40x e 190x. Pesos-base v2: 2200, 1000, 30, 3, 2, multiplicados por (100 - reserva percentual), em escala 600000. A soma dos pesos-base ponderados pelos multiplicadores é 6000; portanto, quando todos os prêmios estão financiados, o retorno bruto teórico é (100 - reserva)% como na versão anterior. A variância diminui; os prêmios grandes tornam-se mais raros. Prêmios não financiados continuam com chance zero, sem redistribuição dos pesos. O retorno efetivo pode ser menor.

Exemplo de reserva 10% e fundo suficiente: 33% devolução integral, 15% pato, 0,45% tartaruga, 0,045% jacaré, 0,03% bônus, 51,475% sem prêmio. Ganho líquido total 15,525%. Não há garantia de prêmio por número de giros. Devolução integral não é ganho líquido.

A tabela do cliente usa a mesma função de cotação do servidor. O prefixo v2 nos termos rejeita clientes antigos antes de debitar novas rodadas. A auditoria mantém as escalas 60000 (histórica) e 600000 (nova) e os recibos anteriores permanecem intactos. Não há alteração de saldos, reserva configurada, regras do Blackjack, monitoramento, carteira ou esquema de banco. Os pools legados de migração permanecem inalterados.
