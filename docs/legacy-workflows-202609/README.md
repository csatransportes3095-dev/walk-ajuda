# Arquivo de rotinas de patch de setembro de 2026

Estes seis arquivos são preservados integralmente (mesmos blobs Git) fora de .github/workflows. Não são testes de regressão ativos. Eram rotinas de patch com permissão contents: write, direcionadas a branches históricas, e contêm blocos de scripts com indentação YAML inválida. O GitHub registrava falhas sem jobs em cada push, inclusive no commit 00cc3475e83f9667fc8d6c3ab7066af17e4942e1, anterior ao multiplayer.

Evidências no commit b79f1bbe5eaf3dd245c87219841b5edbdbcac3c0: Actions runs 51427448593, 51427446854, 51427442620, 51427444937, 51427440069, 51427437753. Todos falharam antes de criar jobs. Os workflows de validação H2 Games e PIX permanecem ativos e inalterados neste commit.

Não executar nem restaurar estas rotinas automaticamente: elas contêm operações de escrita em branches diferentes. Qualquer recuperação deve revisar a necessidade atual, corrigir e validar a sintaxe em ambiente isolado e obter autorização. A mudança não altera código de aplicação, dados, configuração de produção ou branches históricas.

Blobs originais:
- h2ads-privacy-guard-cdp-hotfix.yml: 1b39ba8b9d63d04be9276447235583a33ab0aa3b
- fix-loan-settlement-reconciliation-20260907.yml: 4107aad870a57b15c7f8f68e325a3d49c1356de8
- backup-auto-recovery-20260909.yml: 34e8c12046fe96dc1f703661c6cdb20958e8489d
- fix-h2ads-worker-crash-prod-20260908.yml: 597000727c6982ef384eed35171ed93647c5f806
- product-manifest-acceptance.yml: 17ad79d8be492332cd46a737444d4624a2576290
- h2ads-schedule-single-block.yml: 870b54cd1f680eda25282309b23711eb0bfd78e3
