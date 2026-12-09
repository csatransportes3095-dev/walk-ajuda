# Central de Placas V3 — progresso

## Estado do checkout

- Branch: `feature/central-placas-v3-automatico`
- Commit de base desta etapa: `ee35680260d85cf8cd9bfee4352c0011c41981b2`.
- Worktree isolado: `C:\Users\jhony\AppData\Local\Temp\walk-ajuda-central-placas-v3-automatico`.
- O checkout principal de sorteios não foi alterado.
- Antes do commit desta etapa, a branch remota foi verificada e estava no mesmo commit de base.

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

## Retoma do fluxo manual autorizado

Na branch `feature/central-placas-v3-automatico`, o adaptador da extensão lê somente o título da aba consultada manualmente. Ele reconhece marca, modelo e ano quando rotulados e continua aceitando o título simples usado pela extensão anterior. O painel pode enfileirar esses dados e processá-los sequencialmente, validando novamente o lote no servidor.

O processamento de fila aceita somente itens de origem `extension`; fixtures continuam isoladas e não podem criar registros ou entrar no cofre. O armazenamento automático de correspondências autorizadas foi adicionado como configuração administrativa persistida, validada no backend e desligada por padrão. Quando desativada, os registros permanecem pendentes para confirmação individual.

Não foi implementada consulta HTTP automatizada à fonte pública, acesso a `/api/` ou extração de conteúdo da página. A confirmação escrita descrita acima continua necessária antes de habilitar qualquer adaptador que faça consultas externas.

## Validação desta retoma

- Testes focados do domínio e router: 26/26 passaram.
- Testes do extrator da extensão: 3/3 passaram; `popup.js` e `options.js` passaram na verificação de sintaxe.
- Build de produção: passou.
- `tsc --noEmit`: permanecem os 107 erros preexistentes em 27 ficheiros fora desta implementação; não há erros nos ficheiros alterados nesta retoma.
- A migração não foi executada contra uma base de dados. A nova configuração é adicionada de forma idempotente e inicia desligada (`DEFAULT 0`).

## Pendências para integração automática com fonte externa

O fluxo entregue nesta etapa cobre consultas iniciadas manualmente: a extensão lê o título da aba ativa, o painel enfileira os campos recebidos e o servidor compara o candidato com o lote. O worker consome os dados já recebidos; ele não consulta um serviço de placas nem extrai informações de uma resposta externa. Portanto, a integração automática de fonte externa ainda não está concluída.

Antes de implementá-la, faltam:

1. Identificar um fornecedor que permita expressamente consultas automatizadas e obter sua documentação/termos e autorização aplicável. A fonte pesquisada anteriormente não tem autorização expressa para automação; não usar as rotas bloqueadas pelo `robots.txt`.
2. Definir o endpoint e o contrato autorizados, incluindo autenticação, campos permitidos, limites de taxa e ambiente de homologação. Se houver credencial, ela deverá permanecer em configuração segura do servidor, nunca na extensão.
3. Implementar no servidor um adaptador para processar cada item da fila sequencialmente contra essa fonte autorizada, extrair apenas placa, marca, modelo e ano, validar a resposta e tratar limites, timeout, falha e repetição sem duplicar registros.
4. Manter a ativação desabilitada por padrão, exigir autorização administrativa no servidor e registrar auditoria antes de qualquer consulta ou armazenamento automático.
5. Validar o adaptador em homologação com autorização e dados aprovados pelo fornecedor; aplicar a migração nesse ambiente antes de planejar produção.

Até essas etapas serem concluídas, a extensão não faz consultas externas e o uso continua limitado a resultados obtidos manualmente pelo operador. Não executar migração em produção nem ativar processamento externo sem autorização e validação em homologação.
