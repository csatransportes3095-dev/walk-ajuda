# H2 Games — homologação em aparelhos físicos (PR #951)

**Status: roteiro e ambiente local, não um laudo de teste físico.** O GitHub Actions verifica a compilação do kit e as rotas HTTP isoladas; não substitui a observação de toque, áudio e estabilidade em Android/iOS. O kit usa os componentes reais e o router real com cinco clientes sintéticos, OTP pré-semeado e MySQL descartável. Não envia e-mail, não aceita dinheiro real e não acessa o Render nem o banco de produção.

## Preparar o ambiente

No computador de homologação (Node 22, pnpm e Docker), use um clone limpo da branch `fix/h2-games-round-flow-20261223`. Não copie o .env nem credenciais do ambiente produtivo. Registre `git rev-parse HEAD` no relatório de teste.

```sh
pnpm install --frozen-lockfile --ignore-scripts
docker run --rm --name h2-physical-qa-mysql \
  -e MYSQL_ROOT_PASSWORD=h2-qa-root-only \
  -e MYSQL_DATABASE=h2_multiplayer_ci \
  -e MYSQL_USER=h2_ci -e MYSQL_PASSWORD=h2-ci-fixture-only \
  -p 127.0.0.1:43306:3306 -d mysql:8.0
```

Aguarde o MySQL ficar pronto (consulte `docker logs h2-physical-qa-mysql`). Execute:

```sh
H2_PHYSICAL_QA=1 pnpm exec tsx scripts/h2-physical-qa.ts
```

O servidor local imprime cinco códigos distintos, de uso único e válidos por até duas horas. A carteira começa em R$ 1.000,00 fictícios. O script recusa banco não vazio e qualquer DATABASE_URL diferente do banco descartável local. Nenhum código ou token deve ser enviado em relatórios.

### Abrir em aparelhos reais

- Android com cabo USB: em aparelho próprio autorizado para depuração, use `adb reverse tcp:4182 tcp:4182`, depois abra `http://127.0.0.1:4182` no Chrome do aparelho. Para dois aparelhos USB, faça o reverse em cada um (use `adb -s <serial> reverse ...`).
- Android/iOS na mesma rede privada: é necessário HTTPS com certificado confiável que inclua o IP privado do computador. Configure `H2_QA_BIND=<IP privado>`, `H2_QA_TLS_KEY=<arquivo local da chave>` e `H2_QA_TLS_CERT=<arquivo local do certificado>` junto de `H2_PHYSICAL_QA=1`; abra a URL HTTPS impressa. O launcher recusa LAN sem TLS. Use certificado autorizado e confiável nos aparelhos; **não ignore alertas de certificado** e nunca compartilhe a chave privada. Não faça port forwarding público.
- Um código por navegador/aparelho; não reutilize um código consumido. O segundo aparelho entra em Multiplayer no mesmo jogo, sem dados pessoais.

## Checklist obrigatório (registrar aprovado/reprovado/não executado)

| Cenário | Evidência |
|---|---|
| Android Chrome e iPhone Safari, ao menos dois aparelhos independentes | Modelo/versão SO/navegador, commit, data |
| Lobby e modos Solo/Multiplayer em todos os oito jogos | Captura em cada aparelho |
| Blackjack: 2 a 5 participantes, mensagem de mesa pronta/completa, pedir/parar, saída com devolução | Estado dos dois participantes e saldo fictício |
| Truco Paulista/Mineiro: cartas, aumentos, correr, troca de mão | Vídeo curto da sincronização |
| Poker: cartas ocultas, troca e revelação | Capturas dos dois participantes |
| Dominó: seleção, toque/arraste, compra, passe | Registro de interação |
| Tranca: compra, lixo, baixar jogo, ordenar, descarte; mão legível sem sobreposição; botão 44 px | Capturas com rolagem e vídeo de toque |
| Roleta/Jacaré: previsões ocultas e mesmo resultado | Capturas simultâneas |
| Bloquear tela, alternar aplicativos, recarregar, perda de Wi-Fi e reconectar antes do prazo | Resultado/estado recuperado, sem duplicidade |
| Prazo expira: relógio visual e encerramento confirmado pelo servidor | Capturas antes/depois |
| Áudio: ativar/desativar, volume, voz pt-BR no Truco, foco, modo silencioso | Observação humana (TTS não é gravação profissional) |
| Orientação retrato/paisagem, teclado, fontes maiores e reduzir movimento | Capturas, ausência de corte/overflow |
| Saldo fictício íntegro e sem qualquer depósito/saque | Antes/depois; não testar PIX real |

## Encerrar e aprovar

Ao finalizar, Ctrl+C no launcher e `docker stop h2-physical-qa-mysql`. O contêiner foi iniciado com --rm e sem volume de dados. Remova o reverse USB se utilizado e apague os dados locais da origem de homologação no aparelho.

Registre cada cenário e aparelho como aprovado, reprovado ou não executado; não anexe tokens, códigos de acesso, dados pessoais ou certificados/chaves. Qualquer falha de áudio, toque, retomada ou integração exige correção ou aceite explícito. O gabarito visual original permanece necessário para declarar equivalência. A aprovação do CI/kit não autoriza merge ou deploy.
