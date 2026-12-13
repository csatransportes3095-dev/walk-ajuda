# Mídia do Blackjack 21

## Pasta dos arquivos

Coloque os cinco vídeos neste caminho absoluto:

`C:\H2Colombiano\walk-ajuda\client\public\blackjack-media`

O pôster de fallback já está nessa pasta:

- `dealer-poster.webp` — imagem original otimizada, 1600×900. Não é necessário substituí-la.

## Os cinco clipes do dealer

| Arquivo | Estado | Duração recomendada | Reprodução |
| --- | --- | ---: | --- |
| `dealer-idle.webm` | Aguardando | 4–6 s | Loop contínuo e sem emenda visível |
| `dealer-preparing.webm` | Preparando | 0,5–0,7 s | Uma vez |
| `dealer-dealing.webm` | Distribuindo | 1,0–1,2 s | Uma vez |
| `dealer-revealing.webm` | Revelando a carta | 0,5–0,7 s | Uma vez |
| `dealer-ending.webm` | Encerrando a rodada | 1,0–1,5 s | Uma vez |

## Especificação de exportação

- **Resolução final:** 1280×720 pixels, proporção 16:9, igual para os cinco clipes. Preserve também um master 1920×1080, se disponível.
- **Formato/codec:** contêiner WebM com vídeo VP9, perfil 0, pixel format 8-bit `yuv420p`. Não inclua faixa de áudio nos vídeos; o áudio da interface é separado e sincronizado pelos eventos das cartas.
- **Quadros:** 30 fps constante (CFR) em todos os clipes. Não misture taxas de quadros.
- **Tamanho:** mire em até 1,5 MB para `dealer-idle.webm` e até 1 MB para cada clipe de ação; limite recomendado de 5,5 MB para o conjunto. Como referência, use bitrate médio próximo de 1,5 Mb/s e evite ultrapassar 2 Mb/s.
- **Entrega móvel:** mantenha os clipes curtos, sem resolução maior que 1280×720 na versão entregue e sem trilha de áudio redundante.

## Cortes atuais — observações de continuidade

Os cinco WebM atuais foram gerados para validar localmente o carregamento e a sincronização. Os trechos abaixo são aproximados; os MP4 originais foram preservados.

| Saída | Origem | Trecho aproximado |
| --- | --- | ---: |
| `dealer-idle.webm` | `6665483-uhd_3840_2160_30fps.mp4` | 10,95–15,45 s |
| `dealer-preparing.webm` | `6665483-uhd_3840_2160_30fps.mp4` | 2,45–3,10 s |
| `dealer-dealing.webm` | `6665483-uhd_3840_2160_30fps.mp4` | 2,95–4,15 s |
| `dealer-revealing.webm` | `6665613-uhd_3840_2160_30fps.mp4` | 3,15–3,80 s |
| `dealer-ending.webm` | `5920617-uhd_4096_2160_25fps.mp4` | 6,00–7,50 s |

Os cinco arquivos foram decodificados e verificados como VP9 Profile 0, 1280×720, `yuv420p`, 30 fps, sem áudio; somam 507.275 bytes. Os clipes de revelação e encerramento mostram planos/mãos de outras cenas, então não formam uma sequência visual totalmente contínua. O responsável aprovou preservar estes clipes e o layout atual; não os substituir nem alterar o visual sem nova autorização.

Para navegadores sem suporte a WebM VP9, há cópias silenciosas H.264 de compatibilidade (`dealer-idle-fallback.mp4`, `dealer-preparing-fallback.mp4`, `dealer-dealing-fallback.mp4`, `dealer-revealing-fallback.mp4` e `dealer-ending-fallback.mp4`). Elas usam os mesmos cortes e dimensões; a mesa escolhe VP9 quando o navegador o declara compatível e usa MP4 H.264 como fallback. No browser integrado desta validação, o VP9 não é suportado, então a prévia seleciona H.264; isso valida a apresentação, mas não substitui a verificação de playback VP9 em um navegador com esse decoder.

O responsável pelo repositório confirmou que os arquivos foram baixados do Pexels, foram gerados por IA e não mostram pessoas reais. Os IDs das fontes são `6665483`, `6665613` e `5920617`. Os [termos do Pexels](https://www.pexels.com/terms-of-service/) concedem licença mundial, não exclusiva e sem royalties para usar, copiar, modificar e adaptar conteúdo para fins comerciais ou não comerciais; a [licença](https://www.pexels.com/license/) também permite uso comercial sem atribuição, sujeita às restrições aplicáveis. Como os clipes são incorporados a uma experiência interativa e não redistribuídos como cópias avulsas, esse escopo geral abrange o uso no Blackjack 21. A ausência de releases individuais é baseada na declaração do responsável de que não há pessoas reais identificáveis; se algum clipe representar ou imitar uma pessoa real identificável, obtenha a autorização correspondente. Não sugira endosso dos retratados. Os MP4 masters continuam em `client/public/blackjack-media`, mas o build de produção os exclui; os WebM e fallbacks permanecem nos artefatos de build.

## Personagem, enquadramento e continuidade

Use gravação original ou mídia licenciada. Os cinco clipes precisam mostrar o mesmo dealer adulto, camisa branca, colete preto e gravata-borboleta, na mesma mesa, cenário, iluminação e balanço de cores do pôster.

- Câmera frontal fixa, na altura dos olhos de uma pessoa sentada diante da mesa; sem cortes, zoom, panorâmica ou mudança de lente.
- Mantenha o dealer centralizado e na mesma escala. O rosto, tronco e mãos devem permanecer dentro do enquadramento; deixe a metade inferior mostrar o tecido verde e o acabamento dourado da mesa.
- Preserve posição, foco, exposição, temperatura de cor e profundidade de campo em todos os clipes.
- Comece e termine os clipes de ação numa pose neutra compatível com o clipe de espera. O clipe de espera deve ser um loop contínuo.
- Não use quadros pretos, flashes, transições embutidas, legendas ou movimentos bruscos. As transições da interface fazem o crossfade entre os clipes.

## Prévia local

Na raiz do repositório, inicie o Vite:

```powershell
pnpm exec vite --host 127.0.0.1 --port 5173 --strictPort
```

Abra `http://127.0.0.1:5173/blackjack-preview.html`. A prévia verifica uma vez cada nome de arquivo, mostra o que está faltando e só carrega vídeos encontrados com MIME WebM. Atualize a página depois de adicionar ou substituir mídia.

Os botões da prévia permitem selecionar cada estado do dealer, testar distribuição, pedir uma carta de fixture e revelar a carta do dealer. A fixture é visual: não chama API, não autentica, não usa carteira e não executa nem altera as regras do jogo. Ative os controles de áudio antes das ações para ouvir os efeitos sincronizados. O vídeo fica mudo; as cartas e o áudio usam os mesmos eventos de apresentação.

## Áudio

Atualmente, os efeitos de carta, resultado e ambiente são gerados localmente pelo Web Audio; não há arquivos de áudio externos nem requisições de áudio. Se forem desejados sons gravados naturais, forneça gravações originais ou licenciadas e integre-as separadamente — não embuta áudio nos WebM.
