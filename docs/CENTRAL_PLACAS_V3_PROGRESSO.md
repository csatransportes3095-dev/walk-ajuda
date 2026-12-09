# Central de Placas V3 — progresso

## Estado do checkout

- Branch: `feature/central-placas-v3-automatico`
- Commit de base: `7f4a694f6cee935bb2e70ac594c07163af449f25`
- Checkout: `/tmp/placas-v3-audit`
- Estado remoto: igual ao checkout no início desta correcção.
- O ficheiro de progresso não existia antes desta retoma.

## Alterações desta retoma

Foi acrescentada a tabela `admin_placa_queue` à migração idempotente da Central de Placas. A tabela guarda lote, dados do candidato previamente autorizado, origem, limite de consultas, tentativas, lease, estado, erro e resultado.

Foram acrescentadas as rotas administrativas `queueStatus`, `enqueueFixture`, `claimNext` e `completeQueueItem`. A claim bloqueia o lote, recupera leases expirados, respeita o limite de consultas por minuto e entrega apenas um item por vez. A conclusão exige o lease correcto.

Foi criado `server/adminPlacaQueueDomain.ts` com as regras puras de lease, limite, progresso e previsão de término. Os testes correspondentes cobrem recuperação de lease, limite por minuto, contadores e ETA.

## Validação

- Testes do domínio e das rotas: 24/24 passaram.
- Testes nativos da extensão Chrome: 4/4 passaram.
- Build completo: passou com exit code 0.
- `tsc --noEmit`: o repositório já contém 107 erros em 27 ficheiros fora da Central de Placas. Não foram encontrados erros nos ficheiros desta correcção.

## Verificação da fonte pretendida

Foi verificado `https://dadosdaplaca.com.br/`. A página pública de resultado usa rotas no formato `/PLACA` e apresenta `Marca`, `Modelo` e `Ano` em HTML. A página inicial anuncia consulta básica gratuita, sem cadastro, e limita o resultado básico a placa, marca, modelo, ano e cor.

O `robots.txt` permite `/`, mas bloqueia `/api/`, `/admin` e `/pix-`. A implementação não deve usar `/api/`. Os termos permitem uso pessoal e profissional legítimo, mas não contêm autorização expressa para processamento automatizado.

`enqueueFixture` continua a ser o adaptador de validação. Falta implementar o adaptador público que faz um GET sequencial para `/PLACA`, extrai somente os nós rotulados `Marca`, `Modelo` e `Ano`, ignora o restante do HTML e envia o resultado validado para a fila. A extensão ainda não deve aceder a `/api/` nem extrair proprietário, CPF/CNPJ, RENAVAM, chassi, restrições, débitos ou FIPE.

Antes de activar a fonte em produção, deve ser obtida confirmação escrita da 7 Mobile LTDA sobre automação de consultas básicas. Até essa confirmação, a branch pode ser guardada e revista no VS Code, mas o deploy de produção e a activação do adaptador real ficam bloqueados.

Fontes consultadas: `https://dadosdaplaca.com.br/`, `https://dadosdaplaca.com.br/robots.txt`, `https://dadosdaplaca.com.br/termos`, `https://dadosdaplaca.com.br/privacidade`, `https://dadosdaplaca.com.br/como-funciona` e `https://dadosdaplaca.com.br/JGY-3446`.
