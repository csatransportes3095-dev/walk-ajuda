# Extensão Walk Ajuda · Central de Placas V3

## Preparação do backend

Antes de usar `/admin/placa`, execute no diretório raiz do projeto:

```powershell
pnpm exec tsx scripts/apply-admin-placa-migration.ts
```

Configure `DATABASE_URL` para o banco do ambiente autorizado. A migração cria somente tabelas `admin_placa_*` e insere a configuração inicial de forma idempotente; não aponte para produção antes da validação e aprovação do deploy.

## Instalação local no Chrome

1. Abra `chrome://extensions`.
2. Ative **Modo do desenvolvedor**.
3. Clique em **Carregar sem compactação** e selecione esta pasta `chrome-extension/admin-placa-v3`.
4. No painel `/admin/placa`, abra **Configuração da extensão**, selecione um lote e copie a configuração JSON.
5. No Chrome, abra os detalhes da extensão → **Opções**, cole o JSON e clique em **Importar e salvar**.
6. Abra uma consulta que o operador iniciou manualmente e clique no ícone da extensão. A extensão extrai os campos do título e abre o painel autenticado.
7. No painel, adicione a consulta manual à fila e inicie o processamento sequencial. O servidor compara modelo/ano com o lote; não faz consultas externas.
8. Por padrão, correspondências ficam pendentes para confirmação individual. O armazenamento automático só é ativado por um administrador, que confirma a autorização da fonte nas configurações do painel.

## Privacidade e limites

- Usa Manifest V3 e permissões `activeTab` e `storage` apenas.
- Lê somente o título da aba ativa depois do clique do operador e extrai placa, marca (quando identificada), modelo e ano.
- Não lê CPF, proprietário, endereço, telefone, RENAVAM ou chassi.
- Não guarda nem transmite cookies ou tokens administrativos.
- Não automatiza consultas externas, não acessa conteúdo do site consultado e não contorna limites.
- O link encaminha apenas placa, modelo, ano e identificador do lote ao painel configurado. A autenticação e a validação final ocorrem no servidor.
- O filtro memorizado é uma indicação local; o servidor compara novamente com as regras persistidas do lote.
- Dados do simulador/fixtures nunca entram na fila da extensão nem no cofre.
