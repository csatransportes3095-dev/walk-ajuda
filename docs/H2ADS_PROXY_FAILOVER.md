# H2ADS — failover automático de proxy

## Objectivo

Quando a rota autorizada actualmente atribuída ao Worker falha de forma definitiva, o Worker pede ao servidor a próxima rota disponível do pool autorizado. A sessão continua protegida durante todo o processo: o tráfego é suspenso, a nova rota é preparada e validada e só depois é confirmada pelo Chrome e libertada.

## Fluxo

1. O Worker detecta uma falha definitiva na rota activa.
2. O tráfego é suspenso pelo relay local; não existe fallback directo para a rede.
3. O Worker chama `POST /api/h2ads/worker/proxy/:instanceId/failover` com a categoria normalizada da falha.
4. O servidor autentica o Worker, exige a revisão actual, confirma que a instância pertence ao Worker e reserva a próxima rota `available` autorizada através da mesma camada de provisioning já existente.
5. A credencial pendente é sincronizada pelo Worker. A nova rota é testada por DNS/TCP/CONNECT/TLS, IP público e verificação independente do Chrome.
6. A confirmação da activação ocorre apenas com a sessão em `browser_open`, Worker autenticado, revisão actual, instância atribuída e IP público verificado.
7. O backend do relay é trocado mantendo o mesmo front relay, a mesma janela do Chrome e o mesmo perfil. O tráfego só é libertado após a confirmação completa.

Os watchdogs de IP, kill switch e telemetria também encaminham falhas definitivas para este fluxo, em vez de aguardarem apenas o ciclo periódico de recuperação. Falhas classificadas como `proxy_path_unverified` são tratadas como falhas de rota e não permitem que a sessão permaneça indefinidamente presa ao proxy degradado.

## Falhas que podem activar rotação

A rotação automática é limitada a falhas de infraestrutura ou autorização da rota: autenticação `407`, falhas DNS da rota, conexão recusada, timeout TCP, proxy inacessível, falha TCP/CONNECT/TLS, relay local indisponível, IP de saída inválido ou falha de verificação do caminho do Chrome.

Desafios Google/anti-bot, indisponibilidade dos verificadores externos e respostas genéricas de verificadores não seleccionam automaticamente outro proxy. Nestes casos o tráfego permanece protegido e suspenso para evitar uma rotação indevida.

## Protecções

- A fila utilizada é a fila existente de proxies previamente carregados e autorizados; não há fallback directo nem criação de credencial no Worker.
- O endpoint é autenticado e não devolve credenciais de proxy.
- Pedidos concorrentes do mesmo Worker são bloqueados e há um intervalo mínimo de 30 segundos entre pedidos automáticos.
- Se já existir uma activação pendente para a instância, novas detecções reutilizam essa activação em vez de reservar outro proxy.
- O Chrome, a janela e o perfil existentes permanecem abertos durante a troca.
- O front relay permanece limitado a `127.0.0.1` e o backend só é activado depois da validação da rota.
- IPv4/IPv6 directo, WebRTC e estados de relay continuam sujeitos às protecções de privacidade já existentes.
- Se qualquer etapa de validação ou confirmação falhar, o kill switch mantém o tráfego suspenso; o sistema não encaminha directamente pela ligação local.

## Endpoint do Worker

`POST /api/h2ads/worker/proxy/:instanceId/failover`

Corpo mínimo:

```json
{"errorCategory":"proxy_connection_refused"}
```

O servidor valida o formato da categoria, o Worker e a propriedade da instância. A resposta representa o estado de provisioning (`reconnecting` ou `preparing`) e nunca deve ser tratada como autorização final: a sessão só pode ser reactivada após a confirmação do Chrome e do IP público.

## Validação realizada

A alteração foi validada com os testes nativos de recuperação, troca manual, rotação e classificação de erros, além dos testes do endpoint Worker, activação, segurança, validação, limpeza do pool e guardas finais de privacidade. O deploy de produção e a confirmação no Worker real permanecem separados desta alteração e exigem validação operacional própria.
