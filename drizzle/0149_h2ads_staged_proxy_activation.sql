CREATE TABLE IF NOT EXISTS `h2ads_proxy_pending_activations` (
  `instanceId` int NOT NULL,
  `proxyPoolId` int NOT NULL,
  `validationResult` text NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updatedAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`instanceId`),
  UNIQUE KEY `h2ads_pending_proxy_pool_uq` (`proxyPoolId`)
) ENGINE=InnoDB;
