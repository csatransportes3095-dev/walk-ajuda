ALTER TABLE `h2ads_instance_browser_runs`
  ADD COLUMN IF NOT EXISTS `relayStatus` enum('unknown','online','offline','suspended') NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS `chromeStatus` enum('unknown','starting','open','closed','failed') NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS `proxyStatus` enum('unknown','verified','unverified','blocked','suspended') NOT NULL DEFAULT 'unknown',
  ADD COLUMN IF NOT EXISTS `telemetryAt` timestamp NULL;
--> statement-breakpoint
ALTER TABLE `h2ads_browser_workers`
  ADD COLUMN IF NOT EXISTS `agentScriptHash` varchar(64) NULL,
  ADD COLUMN IF NOT EXISTS `runnerScriptHash` varchar(64) NULL,
  ADD COLUMN IF NOT EXISTS `sessionScriptHash` varchar(64) NULL,
  ADD COLUMN IF NOT EXISTS `sessionIoScriptHash` varchar(64) NULL;
