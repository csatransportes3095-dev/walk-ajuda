# Referência técnica de apresentação do Jacaré

Inspeção estática do APK enviado como referência. O arquivo contém folhas de sprites de 575 × 1.020 px em assets/01/slots e assets/02/slots, telas de 800 × 480 px e arquivos de áudio separados. A presença desses arquivos não confirma regras de pagamento, percentuais, licenciamento nem o funcionamento do código interno.

A implementação H2 é original: monta em canvas uma faixa raster de 128 × 1.344 px usando o atlas de animais existente no site; duas sequências idênticas de seis células permitem translação contínua. O mesmo recurso é usado pelos quatro rolos durante a animação, sem filtro animado. Se o canvas não estiver disponível, a faixa HTML existente permanece como fallback. A preferência de movimento reduzido do dispositivo é respeitada.

O card do Jacaré se expande dentro da central de jogos, mantendo os controles e a carteira fictícia. Nenhum recurso do APK, código de acesso ou regra administrativa é importado. Nenhuma alteração nas quatro colunas, cinco linhas, probabilidades, multiplicadores, saldo ou auditoria. O servidor fornece o resultado real da rodada; a faixa em movimento é apenas decorativa.

Validação visual necessária em dispositivo móvel: conferir rolos contínuos, parada sequencial, controles no card, preferência por movimento reduzido, falha de carregamento do atlas e retorno à central. Os testes de CI não substituem inspeção no navegador.
