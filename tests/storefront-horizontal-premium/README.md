# Vitrine horizontal: navegador e capturas

Este ambiente monta o `StorefrontProductCard` de produção com o bundle CSS efetivamente compilado pelo build da aplicação e os quatro CSS públicos carregados pelo `client/index.html`. A configuração resolve a entrada CSS pelo `dist/public/index.html` e valida utilitários essenciais antes de construir o harness; não executa um scan Tailwind isolado com candidatos incompletos. A grade externa mantém o comportamento efetivo vigente: uma coluna abaixo de 1024 px e três colunas em desktop. Não inicia o servidor da aplicação nem acessa banco de dados, autenticação, pedidos ou pagamentos.

O `Home.tsx` já usa `lg:!grid-cols-3`, `xl:!grid-cols-3` e `2xl:!grid-cols-3` na base `9c67238d`. Essas regras importantes na camada `utilities` do Tailwind prevalecem sobre a regra importante de quatro colunas, sem camada, do CSS público. Por isso a expectativa de desktop é três, conforme a precedência de camadas em [CSS Cascade 5, §6.1](https://www.w3.org/TR/css-cascade-5/#cascade-sort), o bundle compilado e as capturas do navegador. Nenhuma dessas regras de produção foi alterada pelo harness.

O hook VIP é substituído apenas pelo alias deste Vite de teste. O componente usa sua função real `requestProductManifest`; o harness responde ao evento com um diálogo simulado de aceitar/recusar e registra os argumentos dos callbacks. O navegador bloqueia todas as requisições externas.

## Executar

Na raiz do repositório, com as dependências do lockfile já instaladas:

```sh
corepack pnpm build
corepack pnpm exec vite build --config tests/storefront-horizontal-premium/vite.config.ts
STOREFRONT_BROWSER=/caminho/do/modulo/playwright node tests/storefront-horizontal-premium/browser.mjs
```

`STOREFRONT_BROWSER` pode apontar para um Playwright instalado separadamente, sem adicioná-lo às dependências de produção. Se omitido, usa o módulo `playwright` resolvido pelo Node. `STOREFRONT_CHROMIUM` permite usar um Chromium já instalado; por padrão usa o navegador instalado pelo Playwright. Em ambientes sem `/tmp`, aponte `TMPDIR` para uma pasta temporária gravável do workspace.

O build fica em `tmp/storefront-horizontal-premium-dist`. Capturas e `report.json` ficam em `artifacts/storefront-horizontal-premium`; os caminhos podem ser ajustados por `STOREFRONT_DIST` e `STOREFRONT_SCREENSHOTS`.

## Dados e limites da evidência

- Cenários `dual`, `tiers`, `generic`, `single`, `without`, `plain`, `long` e de promoção usam dados declaradamente fictícios. Não alteram o ADM ou preços comerciais.
- O cenário `real` usa somente o recorte público de UBER CARRO / NOME -ALEATÓRIO consultado em 19/12/2026. A procedência, instante e valores originais estão em `real-catalog.json`. O ícone local é uma cópia do arquivo público indicado nesse snapshot.
- A fonte Poppins (pesos 400, 700 e 900, com os subconjuntos publicados) é servida localmente a partir dos mesmos arquivos do Google Fonts referenciados pelo `client/index.html`. Isso permite conferir a tipografia sem rede externa. A família Inter declarada no CSS de corpo não é carregada pelo HTML de produção; mantém-se o mesmo fallback sans-serif.
- As capturas são do componente real compilado em um ambiente isolado. Elas não representam prova de deploy, teste do backend de checkout ou aceite persistido no pedido.
- Os testes verificam fluxo de seleção, aceite, troca e atualização dos limites, recusa/aceite de manifesto, callbacks, VIP, promoções e geometria. O relatório enumera cada resultado efetivamente executado.

## Foto de fundo e ADM

O runner principal preserva os 24 cenários anteriores e chama `wallpaper.browser.mjs`, que acrescenta oito cenários ao mesmo relatório e ao mesmo código de saída. O ADM monta a página real `AdminProducts` e o editor real com a mesma folha de estilos de produção. A única substituição de comportamento é o transporte: consultas, gravações e uploads são respondidos por fixtures na interceptação do navegador. Nenhum servidor, banco ou conta de produção é acessado.

| Cobertura adicional | Verificação |
| --- | --- |
| Card em 320 e 390 px | Herança do produto, foto própria da opção, remoção explícita, restauração, opacidade 0/55/100, ausência de fundo e geometria; aceite e CTA continuam íntegros. O clique no CTA usa apenas `trial`, sem chamar a compra. |
| Imagem indisponível | Resposta 404, retorno ao fundo original e recuperação da mesma URL depois de selecionar outra imagem (A → B → A). |
| Criar produto | Orientação 1080 × 1920 / 9:16, upload real de arquivo para mock, transparência invertida, gravação simulada e reabertura com os valores salvos. |
| Editar produto | Persistência de opacidade zero, troca e remoção da foto; ícone, preço e desconto existentes preservados. |
| Criar opção | Herança inicial e persistência de “Sem imagem nesta opção” sem apagar o padrão do produto. |
| Editar opção | Foto própria com transparência e restauração da herança, mantendo preço e produto. |
| Falha e cancelamento de upload | Erro conserva a foto anterior; salvar fica bloqueado durante envio; resposta tardia de um formulário cancelado não altera o próximo rascunho. |

As URLs `https://assets.fixture.invalid/...` são inteiramente interceptadas e servem os bytes locais de `assets/uber-card-public.png`. O arquivo é uma fixture estática existente, usada também para testar decodificação e eventual otimização WebP do componente. URLs diferentes permitem distinguir herança, substituição e falha; não representam fotos comerciais novas. Qualquer outra tentativa de rede externa falha o teste. Nomes e valores do ADM são explicitamente fictícios.

As regras puras de URL, herança e opacidade têm cobertura separada:

```sh
corepack pnpm exec vitest run server/storefrontCardBackground.test.ts
```

As gravações do ADM comprovam o conteúdo enviado pelos controles e a reabertura a partir da resposta simulada. Não comprovam migração de banco, permissões do servidor ou deploy; essas verificações são independentes.
