#!/bin/sh
set -eu

run_boot_step() {
  name="$1"
  shift
  echo "[BOOT-DIAG] START ${name} timestamp=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  set +e
  "$@"
  code=$?
  set -e
  if [ "$code" -eq 0 ]; then
    echo "[BOOT-DIAG] OK ${name} code=0 timestamp=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
    return 0
  fi
  echo "[BOOT-DIAG] FAILED ${name} code=${code} timestamp=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  return "$code"
}

run_boot_step "db-migrate-status-scope" pnpm exec tsx scripts/apply-status-scope-migration.ts

echo "Verificando migrações pendentes..."
run_boot_step "db-migrate-question-audio" pnpm run db:migrate:question-audio
run_boot_step "db-migrate-private-authenticator-qr" pnpm run db:migrate:private-authenticator-qr
run_boot_step "db-migrate-order-login-improvements" pnpm exec tsx scripts/apply-order-login-improvements-migration.ts
run_boot_step "db-migrate-order-multi-login" pnpm exec tsx scripts/apply-order-multi-login-migration.ts
run_boot_step "db-migrate-order-reserve" pnpm exec tsx scripts/apply-order-reserve-migration.ts
run_boot_step "db-migrate-cpf-vault" pnpm exec tsx scripts/apply-cpf-vault-migration.ts
run_boot_step "db-migrate-customer-login-history" pnpm exec tsx scripts/apply-customer-login-history-migration.ts
run_boot_step "db-migrate-admin-authenticator-vault" pnpm run db:migrate:admin-authenticator-vault
run_boot_step "db-migrate-admin-authenticator-order-links" pnpm run db:migrate:admin-authenticator-order-links
run_boot_step "db-migrate-option-card-appearance" pnpm run db:migrate:option-card-appearance
run_boot_step "db-migrate-product-badge-appearance" pnpm exec tsx scripts/apply-product-badge-appearance-migration.ts
if ! run_boot_step "db-migrate-storefront-card-background" pnpm exec tsx scripts/apply-storefront-card-background-migration.ts; then
  echo "[BOOT-DIAG] Fundo dos cards não foi preparado; servidor não será iniciado com colunas ausentes." >&2
  exit 1
fi
run_boot_step "db-migrate-auto-schedule-options" pnpm exec tsx scripts/apply-auto-schedule-option-migration.ts
run_boot_step "db-migrate-customer-address" pnpm exec tsx scripts/apply-customer-address-migration.ts
run_boot_step "db-migrate-email-generator-history" pnpm exec tsx scripts/apply-email-generator-history-global-20260915.ts
run_boot_step "db-migrate-locadora" pnpm run db:migrate:locadora
run_boot_step "db-migrate-spreadsheet-referral-declaration" pnpm run db:migrate:spreadsheet-referral-declaration
run_boot_step "db-migrate-referral-commission-attribution" pnpm run db:migrate:referral-commission-attribution
run_boot_step "db-migrate-online-support" pnpm run db:migrate:online-support
run_boot_step "db-migrate-cartoes" pnpm run db:migrate:cartoes
run_boot_step "repair-card-installments-created-20261001" pnpm exec tsx scripts/repair-card-installments-created-20261001.ts
run_boot_step "db-migrate-loans-compat" pnpm run db:migrate:loans-compat
run_boot_step "db-migrate-loans-manual-limit" pnpm exec tsx scripts/apply-loans-manual-limit-priority-20260915.ts
run_boot_step "db-migrate-system-backups" pnpm run db:migrate:system-backups
run_boot_step "db-migrate-whatsapp-templates" pnpm run db:migrate:whatsapp-templates
run_boot_step "db-migrate-h2ads" pnpm run db:migrate:h2ads
run_boot_step "db-migrate-h2ads-network" pnpm run db:migrate:h2ads-network
run_boot_step "db-migrate-h2ads-proxy-credentials" pnpm run db:migrate:h2ads-proxy-credentials
run_boot_step "db-migrate-h2ads-browser-workers" pnpm run db:migrate:h2ads-browser-workers
run_boot_step "db-migrate-h2ads-browser-preparation" pnpm run db:migrate:h2ads-browser-preparation
run_boot_step "db-migrate-h2ads-browser-manual-commands" pnpm run db:migrate:h2ads-browser-manual-commands
run_boot_step "db-migrate-h2ads-order-links" pnpm run db:migrate:h2ads-order-links
run_boot_step "db-migrate-h2ads-multi-instance" pnpm run db:migrate:h2ads-multi-instance
run_boot_step "db-migrate-generated-vin-registry" pnpm exec tsx scripts/apply-generated-vin-registry-migration.ts
run_boot_step "db-migrate-h2ads-group-card-color" pnpm run db:migrate:h2ads-group-card-color
run_boot_step "db-migrate-h2ads-proxy-pool" pnpm run db:migrate:h2ads-proxy-pool
run_boot_step "db-migrate-h2ads-runtime-telemetry" pnpm exec tsx scripts/apply-h2ads-runtime-telemetry-migration.ts
run_boot_step "db-migrate-h2ads-proxy-activation" pnpm exec tsx scripts/apply-h2ads-proxy-activation-migration.ts
run_boot_step "vehicle-question-catalog-2016" pnpm exec tsx scripts/apply-vehicle-question-catalog-2016.ts
run_boot_step "loans-recovery-preflight" pnpm exec tsx scripts/apply-loans-recovery-preflight.ts
run_boot_step "loans-recovery-wrapper" pnpm exec tsx scripts/apply-loans-recovery-wrapper.ts
run_boot_step "loans-recovery-20260822-fix" pnpm exec tsx scripts/apply-loans-recovery-20260822-fix.ts --financial-only
run_boot_step "ensure-diamond-loan-profile" pnpm exec tsx scripts/ensure-diamond-loan-profile.ts
run_boot_step "normalize-product-manifests-portuguese" pnpm exec tsx scripts/normalize-product-manifests-portuguese.ts
run_boot_step "bulk-activate-all-main-customers" pnpm exec tsx scripts/activate-all-main-customers-20260905.ts
# Auditoria somente leitura: executada apos server.listen; nao bloqueia recuperacao HTTP.
# Todas as migracoes e recuperacoes de dados permanecem obrigatorias antes de iniciar a API.

run_boot_step "faq-guidelines-20261020" pnpm exec tsx scripts/apply-faq-guidelines-20261020.ts
run_boot_step "db-migrate-third-party-phone-20261020" pnpm exec tsx scripts/apply-third-party-phone-migration-20261020.ts
run_boot_step "coupon-backfill-order-2080000-20261020" pnpm exec tsx scripts/backfill-order-2080000-coupon-20261020.ts

# ColombiaBot: apenas duas tabelas novas, verificadas em MySQL isolado.
# Nunca alterar tabelas de pedidos existentes nem executar migrações fora deste módulo.
run_boot_step "db-migrate-colombiabot" pnpm exec tsx scripts/apply-colombiabot-reliability-migration.ts

echo "[BOOT-DIAG] START server timestamp=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
echo "Iniciando servidor..."
exec node dist/index.js

