# H2 AUTO MONITOR — integração real (não publicar ainda)

Gabarito: aba ADM, grupo autorizado vinculado ao aparelho, Hoje / 7 dias / 30 dias, participantes ativos e eventos observados, lista com nome e último horário. Sem dados fictícios, sem lista de todos os membros, sem inferência de inatividade.

Contrato v1: POST /api/h2-auto/group-monitor com o pareamento existente, endpoint independente do ACK PV. Snapshot completo substitui o anterior; escopo dispositivo/token, timestamps frescos e monotonically increasing, chaves aleatórias por sessão/adesão, sem ID bruto, texto, mídia ou dados de não aderentes. Ativação local e consentimento específico de envio ao ADM. Retirada/desativação substitui o snapshot, inclusive após reconectar. Estado anterior pode persistir enquanto aparelho está offline; expiração de consulta de 24h e limpeza periódica a cada 15 min, com descarte também de vínculos revogados. Retenção: 30 dias de calendário observados; última cópia expira em 24h sem sync. Não confundir dados observados com total do WhatsApp.

Teste físico indispensável: identidade estruturada comparável; adesão específica e retirada; dois autores; notificações repetidas; outros grupos/PV; offline/reconexão; revogação/repareamento; pausa e reinício; virada de dia em Brasília. Testar banco real isolado e autorização de ADM antes de publicar. Não fazer merge, deploy ou publicação do APK até aprovação explícita.

Base de publicação revisada: commit LIVE e96ada48bd9c10b03617335f53a38f4a7a5bcbc9, branch de destino fix/h2ads-proxy-failover-20261213. Portabilidade isolada dos nove arquivos do monitor; não publicar a PR #930 em sua branch antiga, que diverge da produção.
