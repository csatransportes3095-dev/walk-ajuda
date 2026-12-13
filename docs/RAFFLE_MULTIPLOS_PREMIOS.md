# Múltiplos prêmios por sorteio — H2 Colombiano

- Configuração por sorteio: 1 a 100 descrições; o limite é a quantidade de números existentes.
- Os campos legados do primeiro ganhador permanecem; todos os resultados são gravados atomicamente.
- Sorteio manual e automático usa critérios de elegibilidade existentes, sem repetir números e sem resultado parcial se faltarem números elegíveis.
- A primeira reserva protege a configuração; o bootstrap adiciona três colunas e protege sorteios com reservas ou histórico de cobranças.
- Status individual, WhatsApp, arte, notificações e galeria contemplam a ordem dos prêmios.
- Não muda preço, PIX, liberação, conciliação ou regras de participação.
- Antes de produção: executar testes focados, build e validar criação, sorteio com 3 prêmios, prêmio único legado, edição após reserva, falta de elegíveis, repetição do comando e pagamento individual em banco isolado. Não executar sorteios ou cobranças reais para testar.
