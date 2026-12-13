# H2 Games — direção visual e critérios de validação

Escopo: exclusivamente créditos gratuitos de demonstração, sem depósitos, conversão ou saques. O servidor continua sendo a fonte de verdade de cartas, valores, probabilidades e resultados. Não introduzir alterações de probabilidades ou perseguição de perdas. As quatro colunas, três linhas e cinco linhas de premiação permanecem inalteradas.

## Jacaré Dourado
- Máquina em perspectiva frontal, moldura metálica e visor de vidro. Priorizar leitura e movimento contínuo dos rolos, não decoração piscante.
- A faixa de cada rolo tem seis símbolos repetidos duas vezes. A translação ocorre no compositor com dimensões explícitas. Exibir o resultado recebido, em quatro paradas espaçadas em 90 ms. Duração mínima visual de 650 ms; sem espera artificial para quem prefere movimento reduzido.
- Manter saldo, custo, chances e prêmio legíveis. Empate líquido/retorno de valor não é apresentado como ganho líquido.
- Sons opcionais, sem reprodução automática nem efeitos de celebração prolongados.

## Blackjack 21
- Composição frontal: cenário arquitetônico escuro, área superior dedicada ao dealer e mesa em primeiro plano; cartas do dealer e jogador em áreas distintas e legíveis.
- Animação breve em cartas efetivamente novas ou reveladas; controles não dependem da animação. Som local opcional, com feedback de resultado neutro e distinto para cada desfecho.
- O dealer atual é ilustração vetorial, não pessoa filmada. Para atingir o conceito fotorrealista, substituir exclusivamente essa camada por mídia original/licenciada: imagem estática de espera e pequeno clipe local de gesto de distribuição com enquadramento idêntico, sem cartas ou valores impressos. Precarregar, reproduzir uma vez por evento confirmado e manter fallback estático. Nenhum clipe pode determinar ou simular o resultado. Não usar gravações de pessoas sem autorização.

## ADM
- Recarga manual sem teto diário, com senha, motivo e recibo idempotente. Limite técnico de 4.294.967.295 por transação pela coluna existente INT UNSIGNED; limite de armazenamento seguro da carteira permanece. Não altera a recarga diária automática de 1.000.
- Não aceitar pagamentos, créditos resgatáveis ou alterações de resultado.

## Critérios de aceite
- Conferir 360 x 740, 390 x 844, 768 x 1024 e desktop real, com áudio ligado/desligado e preferência por movimento reduzido.
- Confirmar que os rolos movem-se continuamente e a animação final não duplica nem contradiz o resultado.
- Confirmar que a mesa não perde cliques e que a carta oculta não é revelada antes do servidor.
- Repetir recarga administrativa de 1.000 e 5.000 no mesmo dia em conta de teste, verificar saldo compartilhado e histórico; nunca testar com conta de cliente real sem autorização.
- Aprovar testes automatizados e inspeção em navegador antes de aprovar a qualidade visual.
