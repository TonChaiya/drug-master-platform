-- MySQL 8.4 fresh-install schema through 0022. Historical upgrades remain in ../migrations.
-- The bootstrap installer records the original migration filenames and SHA-256 hashes.

CREATE TABLE `agent_commands` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `facility_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `installation_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `command_type` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `payload_json` json DEFAULT NULL,
  `status` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'pending',
  `idempotency_key` varchar(96) COLLATE utf8mb4_unicode_ci NOT NULL,
  `claim_token` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `claimed_installation_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `requested_by` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `result_code` varchar(48) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `result_message` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `expires_at` datetime(3) NOT NULL,
  `claimed_at` datetime(3) DEFAULT NULL,
  `finished_at` datetime(3) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_agent_commands_idempotency` (`facility_id`,`idempotency_key`),
  KEY `idx_agent_commands_dispatch` (`facility_id`,`status`,`created_at`),
  KEY `idx_agent_commands_expiry` (`status`,`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `agent_enrollment_tokens` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `token_hash` char(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `facility_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `created_by` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `expires_at` datetime(3) NOT NULL,
  `consumed_at` datetime(3) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `target_installation_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_agent_enrollment_token_hash` (`token_hash`),
  KEY `idx_agent_enrollment_facility_expiry` (`facility_id`,`expires_at`),
  KEY `idx_agent_enrollment_target` (`target_installation_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `agent_request_nonces` (
  `credential_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `nonce_hash` char(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `expires_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`credential_id`,`nonce_hash`),
  KEY `idx_agent_nonces_expires` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `agent_sync_sessions` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `installation_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `facility_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `declared_office_id` char(5) COLLATE utf8mb4_unicode_ci NOT NULL,
  `expected_rows` int unsigned NOT NULL,
  `received_rows` int unsigned NOT NULL DEFAULT '0',
  `status` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `started_at` datetime(3) NOT NULL,
  `finished_at` datetime(3) DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_agent_sync_facility_status` (`facility_id`,`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `agent_sync_staging` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `session_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `facility_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `drugcode` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `payload_json` json NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_agent_staging_session_drug` (`session_id`,`drugcode`),
  KEY `idx_agent_staging_facility_session` (`facility_id`,`session_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `app_settings` (
  `setting_key` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `value_encrypted` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `updated_by` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`setting_key`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `audit_logs` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `actor_user_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `effective_facility_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `action` varchar(96) COLLATE utf8mb4_unicode_ci NOT NULL,
  `entity_type` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `entity_id` varchar(96) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `before_json` json DEFAULT NULL,
  `after_json` json DEFAULT NULL,
  `request_ip_hash` char(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_audit_facility_created` (`effective_facility_id`,`created_at`),
  KEY `idx_audit_actor_created` (`actor_user_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `drug_catalog_imports` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `facility_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `filename` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `content_hash` char(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `source_version` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_date` date DEFAULT NULL,
  `row_count` int unsigned NOT NULL,
  `imported_by` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_catalog_facility_hash` (`facility_id`,`content_hash`),
  KEY `idx_catalog_facility_created` (`facility_id`,`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `drug_catalog_rows` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `import_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `facility_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `source_row_number` int unsigned NOT NULL,
  `hospdrugcode` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `productcat` varchar(8) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `tmtid` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `specprep` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `genericname` text COLLATE utf8mb4_unicode_ci,
  `tradename` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `dfscode` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `dosageform` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `strength` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `content` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `unitprice` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `distributor` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `manufacturer` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `ised` varchar(8) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `ndc24` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `packsize` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `packprice` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `updateflag` varchar(8) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `datechange` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `dateupdate` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `dateeffective` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_catalog_row_import_code` (`import_id`,`hospdrugcode`),
  KEY `idx_catalog_rows_facility_code` (`facility_id`,`hospdrugcode`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `drug_mappings` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `facility_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `source_drug_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `standard_code` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `standard_source` varchar(8) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `standard_level` varchar(16) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `product_cat` varchar(8) COLLATE utf8mb4_unicode_ci NOT NULL,
  `spec_prep` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `update_flag` varchar(8) COLLATE utf8mb4_unicode_ci NOT NULL,
  `source` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `catalog_import_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `mapped_by` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `mapped_at` datetime(3) NOT NULL,
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `dfscode` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `unit_price` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `distributor` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `ised` varchar(8) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `ndc24` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `packsize` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `pack_price` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `date_change` date DEFAULT NULL,
  `date_update` date DEFAULT NULL,
  `date_effective` date DEFAULT NULL,
  `notes` varchar(500) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_mappings_facility_source` (`facility_id`,`source_drug_id`),
  UNIQUE KEY `uq_mappings_facility_id` (`facility_id`,`id`),
  KEY `idx_mappings_facility_mapped` (`facility_id`,`mapped_at`),
  KEY `idx_mappings_facility_standard_source` (`facility_id`,`standard_source`),
  KEY `idx_mappings_standard_identity` (`standard_source`,`standard_code`,`standard_level`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `facilities` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `facility_code` char(5) COLLATE utf8mb4_unicode_ci NOT NULL,
  `facility_name` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'active',
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_facilities_code` (`facility_code`),
  KEY `idx_facilities_status` (`status`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `agent_installations` (
  `installation_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `facility_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `machine_label` varchar(128) COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_at` datetime(3) DEFAULT NULL,
  `agent_version` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `declared_office_id` char(5) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `enrolled_at` datetime(3) DEFAULT NULL,
  `last_mismatch_office_id` varchar(8) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `last_mismatch_at` datetime(3) DEFAULT NULL,
  `enrolled_by` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `mac_address` varchar(17) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `last_heartbeat_at` datetime(3) DEFAULT NULL,
  `jhcis_connected` tinyint(1) DEFAULT NULL,
  `last_jhcis_check_at` datetime(3) DEFAULT NULL,
  `ip_address` varchar(45) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `superseded_by_installation_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`installation_id`),
  KEY `idx_agent_installations_facility_status` (`facility_id`,`status`),
  CONSTRAINT `fk_agent_installations_facility` FOREIGN KEY (`facility_id`) REFERENCES `facilities` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `agent_credentials` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `installation_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `public_key_id` varchar(96) COLLATE utf8mb4_unicode_ci NOT NULL,
  `encrypted_secret` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `revoked_at` datetime(3) DEFAULT NULL,
  `last_used_at` datetime(3) DEFAULT NULL,
  `superseded_by_credential_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_agent_credentials_public_key` (`public_key_id`),
  KEY `idx_agent_credentials_installation_active` (`installation_id`,`revoked_at`),
  KEY `idx_agent_credentials_superseded_by` (`superseded_by_credential_id`),
  CONSTRAINT `fk_agent_credentials_installation` FOREIGN KEY (`installation_id`) REFERENCES `agent_installations` (`installation_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `export_preview_tokens` (
  `token_hash` char(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `facility_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `selection` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `snapshot_hash` char(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `expires_at` datetime(3) NOT NULL,
  `consumed_at` datetime(3) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`token_hash`),
  KEY `idx_export_preview_facility_active` (`facility_id`,`consumed_at`,`expires_at`),
  CONSTRAINT `fk_export_preview_facility` FOREIGN KEY (`facility_id`) REFERENCES `facilities` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `mapping_export_checkpoints` (
  `facility_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `mapping_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `mapping_updated_at` datetime(3) NOT NULL,
  `export_id` varchar(96) COLLATE utf8mb4_unicode_ci NOT NULL,
  `exported_at` datetime(3) NOT NULL,
  PRIMARY KEY (`facility_id`,`mapping_id`),
  KEY `idx_mapping_export_facility_time` (`facility_id`,`exported_at`),
  CONSTRAINT `fk_mapping_export_checkpoint_mapping` FOREIGN KEY (`facility_id`, `mapping_id`) REFERENCES `drug_mappings` (`facility_id`, `id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `mapping_review_acknowledgements` (
  `facility_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `mapping_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `mapping_updated_at` datetime(3) NOT NULL,
  `catalog_present` tinyint(1) NOT NULL,
  `catalog_tmtid` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `catalog_import_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `confirmed_by` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `confirmed_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`facility_id`,`mapping_id`),
  CONSTRAINT `fk_mapping_review_ack_mapping` FOREIGN KEY (`facility_id`, `mapping_id`) REFERENCES `drug_mappings` (`facility_id`, `id`) ON DELETE CASCADE,
  CONSTRAINT `chk_mapping_review_ack_catalog_present` CHECK ((`catalog_present` in (0,1)))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `rate_limit_buckets` (
  `scope` varchar(48) COLLATE utf8mb4_unicode_ci NOT NULL,
  `client_key_hash` char(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `window_start` datetime(3) NOT NULL,
  `request_count` int unsigned NOT NULL,
  `expires_at` datetime(3) NOT NULL,
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`scope`,`client_key_hash`,`window_start`),
  KEY `idx_rate_limit_buckets_expiry` (`expires_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `schema_migrations` (
  `filename` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `content_hash` char(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `applied_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`filename`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `source_drugs` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `facility_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `drugcode` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `drugname` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `drugnamethai` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `druggenericname` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `drugtype` varchar(8) COLLATE utf8mb4_unicode_ci NOT NULL,
  `pack` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `unitsell` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `unitusage` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `cost` decimal(18,4) DEFAULT NULL,
  `sell` decimal(18,4) DEFAULT NULL,
  `nationaccount` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `drugcode24` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `active` tinyint(1) NOT NULL DEFAULT '1',
  `last_seen_sync_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `source_updated_at` datetime(3) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_source_drugs_facility_code` (`facility_id`,`drugcode`),
  KEY `idx_source_drugs_facility_active` (`facility_id`,`active`),
  CONSTRAINT `fk_source_drugs_facility` FOREIGN KEY (`facility_id`) REFERENCES `facilities` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `standard_imports` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `kind` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `version` varchar(120) COLLATE utf8mb4_unicode_ci NOT NULL,
  `content_hash` char(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `row_count` int unsigned NOT NULL DEFAULT '0',
  `status` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `imported_by` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `started_at` datetime(3) NOT NULL,
  `completed_at` datetime(3) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_standard_import_kind_version` (`kind`,`version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `standard_products` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `standard_code` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `standard_type` varchar(8) COLLATE utf8mb4_unicode_ci NOT NULL,
  `active_ingredient` text COLLATE utf8mb4_unicode_ci,
  `strength` text COLLATE utf8mb4_unicode_ci,
  `dosage_form` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `content_value` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `content_unit` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `dispensing_unit` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `trade_name` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `manufacturer` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci,
  `status` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `raw_nlem` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `export_ised` varchar(8) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `registration_number` varchar(160) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(120) COLLATE utf8mb4_unicode_ci NOT NULL,
  `source_changed_at` datetime(3) DEFAULT NULL,
  `normalized_generic` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_trade` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_manufacturer` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_regno` varchar(160) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_standard_products_code` (`standard_code`),
  KEY `idx_standard_type_status_code` (`standard_type`,`status`,`standard_code`),
  KEY `idx_standard_generic` (`standard_type`,`status`,`normalized_generic`),
  KEY `idx_standard_trade` (`standard_type`,`status`,`normalized_trade`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `standard_sync_runs` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `source` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `method` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `window_begin` date DEFAULT NULL,
  `window_end` date DEFAULT NULL,
  `cursor_value` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `received_rows` int unsigned NOT NULL DEFAULT '0',
  `changed_rows` int unsigned NOT NULL DEFAULT '0',
  `status` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `error_code` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `started_by` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `started_at` datetime(3) NOT NULL,
  `finished_at` datetime(3) DEFAULT NULL,
  `next_window_begin` date DEFAULT NULL,
  `completed_windows` int unsigned NOT NULL DEFAULT '0',
  `total_windows` int unsigned NOT NULL DEFAULT '0',
  `phase` varchar(16) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `idx_standard_sync_source_started` (`source`,`started_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_atc` (
  `tpuid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `atc` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`tpuid`,`change_date`,`atc`),
  KEY `idx_tmt_atc_tpu_change` (`tpuid`,`change_date`),
  KEY `idx_tmt_atc_value_tpu` (`atc`,`tpuid`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_concept` (
  `tmtid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `level_name` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`tmtid`),
  KEY `idx_tmt_concept_level` (`level_name`,`tmtid`),
  KEY `idx_tmt_concept_change` (`change_date`,`tmtid`),
  KEY `idx_tmt_concept_fsn` (`normalized_fsn`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_gp` (
  `gpid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`gpid`),
  KEY `idx_tmt_gp_change` (`change_date`,`gpid`),
  KEY `idx_tmt_gp_fsn` (`normalized_fsn`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_gpp` (
  `gppid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`gppid`),
  KEY `idx_tmt_gpp_change` (`change_date`,`gppid`),
  KEY `idx_tmt_gpp_fsn` (`normalized_fsn`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_gpu` (
  `gpuid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`gpuid`),
  KEY `idx_tmt_gpu_change` (`change_date`,`gpuid`),
  KEY `idx_tmt_gpu_fsn` (`normalized_fsn`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_mastertmt` (
  `tpucode` bigint unsigned NOT NULL,
  `activeingredient` text COLLATE utf8mb4_unicode_ci,
  `strength` text COLLATE utf8mb4_unicode_ci,
  `dosageform` text COLLATE utf8mb4_unicode_ci,
  `contvalue` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `contunit` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `dispunit` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `tradename` text COLLATE utf8mb4_unicode_ci,
  `manufacturer` text COLLATE utf8mb4_unicode_ci,
  `fsn` text COLLATE utf8mb4_unicode_ci,
  `status` tinyint unsigned NOT NULL,
  `normalized_generic` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_trade` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_manufacturer` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`tpucode`),
  KEY `idx_tmt_master_status` (`status`,`tpucode`),
  KEY `idx_tmt_master_generic` (`normalized_generic`),
  KEY `idx_tmt_master_trade` (`normalized_trade`),
  KEY `idx_tmt_master_manufacturer` (`normalized_manufacturer`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_nlem` (
  `tpuid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `nlem` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`tpuid`,`change_date`,`nlem`),
  KEY `idx_tmt_nlem_tpu_change` (`tpuid`,`change_date`),
  KEY `idx_tmt_nlem_value_tpu` (`nlem`,`tpuid`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_regno` (
  `tpuid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `regno` varchar(160) COLLATE utf8mb4_unicode_ci NOT NULL,
  `normalized_regno` varchar(160) COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`tpuid`,`change_date`,`regno`),
  KEY `idx_tmt_regno_tpu_change` (`tpuid`,`change_date`),
  KEY `idx_tmt_regno_value_tpu` (`normalized_regno`,`tpuid`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_relationship` (
  `concept1` bigint unsigned NOT NULL,
  `concept2` bigint unsigned NOT NULL,
  `change_date` date NOT NULL,
  `level_name1` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL,
  `level_name2` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`concept1`,`concept2`),
  KEY `idx_tmt_relationship_reverse` (`concept2`,`concept1`),
  KEY `idx_tmt_relationship_level1` (`level_name1`,`concept1`),
  KEY `idx_tmt_relationship_level2` (`level_name2`,`concept2`),
  KEY `idx_tmt_relationship_change` (`change_date`,`concept1`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_subs` (
  `subsid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`subsid`),
  KEY `idx_tmt_subs_change` (`change_date`,`subsid`),
  KEY `idx_tmt_subs_fsn` (`normalized_fsn`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_sync_runs` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tmt_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `mode` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `started_by` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `received_rows` int unsigned NOT NULL DEFAULT '0',
  `written_rows` int unsigned NOT NULL DEFAULT '0',
  `warnings_count` int unsigned NOT NULL DEFAULT '0',
  `error_code` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `started_at` datetime(3) NOT NULL,
  `finished_at` datetime(3) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  KEY `idx_tmt_sync_runs_status_started` (`status`,`started_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_sync_checkpoints` (
  `run_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `endpoint` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `window_begin` date NOT NULL,
  `window_end` date NOT NULL,
  `status` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `received_rows` int unsigned NOT NULL DEFAULT '0',
  `written_rows` int unsigned NOT NULL DEFAULT '0',
  `attempt_count` int unsigned NOT NULL DEFAULT '0',
  `error_code` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `started_at` datetime(3) DEFAULT NULL,
  `finished_at` datetime(3) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`run_id`,`endpoint`,`window_begin`,`window_end`),
  KEY `idx_tmt_sync_checkpoint_resume` (`run_id`,`status`,`endpoint`),
  CONSTRAINT `fk_tmt_sync_checkpoint_run` FOREIGN KEY (`run_id`) REFERENCES `tmt_sync_runs` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_tp` (
  `tpid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `manufacturer` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_manufacturer` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`tpid`),
  KEY `idx_tmt_tp_change` (`change_date`,`tpid`),
  KEY `idx_tmt_tp_fsn` (`normalized_fsn`),
  KEY `idx_tmt_tp_manufacturer` (`normalized_manufacturer`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_tpp` (
  `tppid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `manufacturer` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_manufacturer` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`tppid`),
  KEY `idx_tmt_tpp_change` (`change_date`,`tppid`),
  KEY `idx_tmt_tpp_fsn` (`normalized_fsn`),
  KEY `idx_tmt_tpp_manufacturer` (`normalized_manufacturer`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_tpu` (
  `tpuid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `manufacturer` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_manufacturer` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`tpuid`),
  KEY `idx_tmt_tpu_change` (`change_date`,`tpuid`),
  KEY `idx_tmt_tpu_fsn` (`normalized_fsn`),
  KEY `idx_tmt_tpu_manufacturer` (`normalized_manufacturer`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_version` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tmt_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `observed_at` datetime(3) NOT NULL,
  `http_latency_ms` int unsigned DEFAULT NULL,
  `core_sync_run_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tmt_version_observation` (`tmt_version`,`observed_at`),
  KEY `idx_tmt_version_value` (`tmt_version`),
  KEY `idx_tmt_version_observed` (`observed_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_vtm` (
  `vtmid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`vtmid`),
  KEY `idx_tmt_vtm_change` (`change_date`,`vtmid`),
  KEY `idx_tmt_vtm_fsn` (`normalized_fsn`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `ttmt_imports` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `version` varchar(120) COLLATE utf8mb4_unicode_ci NOT NULL,
  `filename` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `content_hash` char(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `row_count` int unsigned NOT NULL DEFAULT '0',
  `status` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `imported_by` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `started_at` datetime(3) NOT NULL,
  `completed_at` datetime(3) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_ttmt_imports_version` (`version`),
  UNIQUE KEY `uq_ttmt_imports_hash` (`content_hash`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `standard_datasets` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `source` varchar(8) COLLATE utf8mb4_unicode_ci NOT NULL,
  `state` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `source_version` varchar(120) COLLATE utf8mb4_unicode_ci NOT NULL,
  `content_hash` char(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `tmt_sync_run_id` char(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `ttmt_import_id` char(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `error_code` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `completed_at` datetime(3) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_standard_datasets_tmt_run` (`tmt_sync_run_id`),
  UNIQUE KEY `uq_standard_datasets_ttmt_import` (`ttmt_import_id`),
  KEY `idx_standard_datasets_source_state` (`source`,`state`,`created_at`),
  CONSTRAINT `fk_standard_datasets_tmt_run` FOREIGN KEY (`tmt_sync_run_id`) REFERENCES `tmt_sync_runs` (`id`),
  CONSTRAINT `fk_standard_datasets_ttmt_import` FOREIGN KEY (`ttmt_import_id`) REFERENCES `ttmt_imports` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `standard_dataset_manifests` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `table_name` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `row_count` int unsigned NOT NULL,
  `content_hash` char(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`,`table_name`),
  CONSTRAINT `fk_standard_dataset_manifests_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_active_dataset` (
  `pointer_id` tinyint unsigned NOT NULL AUTO_INCREMENT,
  `singleton_id` tinyint unsigned GENERATED ALWAYS AS (1) STORED,
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `generation` int unsigned NOT NULL DEFAULT '0',
  PRIMARY KEY (`pointer_id`),
  UNIQUE KEY `uq_tmt_active_dataset_singleton` (`singleton_id`),
  KEY `fk_tmt_active_dataset_dataset` (`dataset_id`),
  CONSTRAINT `fk_tmt_active_dataset_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`),
  CONSTRAINT `ck_tmt_active_dataset_singleton` CHECK ((`singleton_id` = 1))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_candidate_acceptances` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `manifest_hash` char(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `assurance` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `coverage_through` date NOT NULL,
  `accepted_by` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `accepted_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`),
  CONSTRAINT `fk_tmt_candidate_acceptance_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_candidate_jobs` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `base_dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `base_generation` int unsigned NOT NULL,
  `requested_by` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `mode` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `plan` json NOT NULL,
  `checkpoint_results` json NOT NULL,
  `next_step` int unsigned NOT NULL DEFAULT '0',
  `attempts` int unsigned NOT NULL DEFAULT '0',
  `fence` int unsigned NOT NULL DEFAULT '0',
  `lease_until` datetime(3) DEFAULT NULL,
  `seed_complete` tinyint(1) NOT NULL DEFAULT '0',
  `received_rows` int unsigned NOT NULL DEFAULT '0',
  `written_rows` int unsigned NOT NULL DEFAULT '0',
  `warnings_count` int unsigned NOT NULL DEFAULT '0',
  `error_code` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`),
  KEY `fk_tmt_candidate_job_base` (`base_dataset_id`),
  KEY `idx_tmt_candidate_jobs_status` (`status`,`updated_at`),
  CONSTRAINT `fk_tmt_candidate_job_base` FOREIGN KEY (`base_dataset_id`) REFERENCES `standard_datasets` (`id`),
  CONSTRAINT `fk_tmt_candidate_job_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_candidate_layouts` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `storage_kind` varchar(12) COLLATE utf8mb4_unicode_ci NOT NULL,
  `base_root_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `patch_hash` char(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `seal_hash` char(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `retained_bytes` bigint unsigned NOT NULL DEFAULT '0',
  PRIMARY KEY (`dataset_id`),
  KEY `fk_tmt_layout_root` (`base_root_id`),
  CONSTRAINT `fk_tmt_layout_candidate` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`),
  CONSTRAINT `fk_tmt_layout_root` FOREIGN KEY (`base_root_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_dataset_atc` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tpuid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `atc` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`,`tpuid`,`change_date`,`atc`),
  KEY `idx_tmt_atc_tpu_change` (`tpuid`,`change_date`),
  KEY `idx_tmt_atc_value_tpu` (`atc`,`tpuid`),
  KEY `idx_tmt_dataset_atc_lookup` (`dataset_id`,`tpuid`,`change_date`),
  CONSTRAINT `fk_tmt_dataset_atc_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_dataset_concepts` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tmtid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `level_name` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`,`tmtid`),
  KEY `idx_tmt_concept_level` (`level_name`,`tmtid`),
  KEY `idx_tmt_concept_change` (`change_date`,`tmtid`),
  KEY `idx_tmt_concept_fsn` (`normalized_fsn`),
  KEY `idx_tmt_dataset_concept_lookup` (`dataset_id`,`level_name`,`tmtid`),
  CONSTRAINT `fk_tmt_dataset_concepts_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_dataset_gp` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `gpid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`,`gpid`),
  KEY `idx_tmt_gp_change` (`change_date`,`gpid`),
  KEY `idx_tmt_gp_fsn` (`normalized_fsn`),
  KEY `idx_tmt_dataset_gp_lookup` (`dataset_id`,`gpid`),
  CONSTRAINT `fk_tmt_dataset_gp_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_dataset_gpp` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `gppid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`,`gppid`),
  KEY `idx_tmt_gpp_change` (`change_date`,`gppid`),
  KEY `idx_tmt_gpp_fsn` (`normalized_fsn`),
  KEY `idx_tmt_dataset_gpp_lookup` (`dataset_id`,`gppid`),
  CONSTRAINT `fk_tmt_dataset_gpp_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_dataset_gpu` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `gpuid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`,`gpuid`),
  KEY `idx_tmt_gpu_change` (`change_date`,`gpuid`),
  KEY `idx_tmt_gpu_fsn` (`normalized_fsn`),
  KEY `idx_tmt_dataset_gpu_lookup` (`dataset_id`,`gpuid`),
  CONSTRAINT `fk_tmt_dataset_gpu_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_dataset_imagelist` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tpuid` bigint unsigned NOT NULL,
  `change_date` date NOT NULL,
  `fsn_hash` char(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  PRIMARY KEY (`dataset_id`,`tpuid`,`change_date`,`fsn_hash`),
  CONSTRAINT `fk_tmt_imagelist_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_dataset_mastertmt` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tpucode` bigint unsigned NOT NULL,
  `activeingredient` text COLLATE utf8mb4_unicode_ci,
  `strength` text COLLATE utf8mb4_unicode_ci,
  `dosageform` text COLLATE utf8mb4_unicode_ci,
  `contvalue` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `contunit` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `dispunit` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `tradename` text COLLATE utf8mb4_unicode_ci,
  `manufacturer` text COLLATE utf8mb4_unicode_ci,
  `fsn` text COLLATE utf8mb4_unicode_ci,
  `status` tinyint unsigned NOT NULL,
  `normalized_generic` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_trade` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_manufacturer` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`,`tpucode`),
  KEY `idx_tmt_master_status` (`status`,`tpucode`),
  KEY `idx_tmt_master_generic` (`normalized_generic`),
  KEY `idx_tmt_master_trade` (`normalized_trade`),
  KEY `idx_tmt_master_manufacturer` (`normalized_manufacturer`),
  KEY `idx_tmt_dataset_master_lookup` (`dataset_id`,`status`,`tpucode`),
  CONSTRAINT `fk_tmt_dataset_master_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_dataset_nlem` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tpuid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `nlem` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`,`tpuid`,`change_date`,`nlem`),
  KEY `idx_tmt_nlem_tpu_change` (`tpuid`,`change_date`),
  KEY `idx_tmt_nlem_value_tpu` (`nlem`,`tpuid`),
  KEY `idx_tmt_dataset_nlem_lookup` (`dataset_id`,`tpuid`,`change_date`),
  CONSTRAINT `fk_tmt_dataset_nlem_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_dataset_raw_atc` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tpuid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `atc` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `change_date` date NOT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`,`tpuid`,`change_date`,`atc`),
  KEY `idx_tmt_atc_tpu_change` (`tpuid`,`change_date`),
  KEY `idx_tmt_atc_value_tpu` (`atc`,`tpuid`),
  KEY `idx_tmt_dataset_raw_atc_lookup` (`dataset_id`,`tpuid`,`change_date`),
  CONSTRAINT `fk_tmt_dataset_raw_atc_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_dataset_raw_nlem` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tpuid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `nlem` varchar(32) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `change_date` date NOT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`,`tpuid`,`change_date`,`nlem`),
  KEY `idx_tmt_nlem_tpu_change` (`tpuid`,`change_date`),
  KEY `idx_tmt_nlem_value_tpu` (`nlem`,`tpuid`),
  KEY `idx_tmt_dataset_raw_nlem_lookup` (`dataset_id`,`tpuid`,`change_date`),
  CONSTRAINT `fk_tmt_dataset_raw_nlem_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_dataset_raw_regno` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tpuid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `regno` varchar(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  `normalized_regno` varchar(160) COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`,`tpuid`,`change_date`,`regno`),
  KEY `idx_tmt_regno_tpu_change` (`tpuid`,`change_date`),
  KEY `idx_tmt_regno_value_tpu` (`normalized_regno`,`tpuid`),
  KEY `idx_tmt_dataset_raw_regno_lookup` (`dataset_id`,`tpuid`,`change_date`),
  CONSTRAINT `fk_tmt_dataset_raw_regno_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_dataset_regno` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tpuid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `regno` varchar(160) COLLATE utf8mb4_unicode_ci NOT NULL,
  `normalized_regno` varchar(160) COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`,`tpuid`,`change_date`,`regno`),
  KEY `idx_tmt_regno_tpu_change` (`tpuid`,`change_date`),
  KEY `idx_tmt_regno_value_tpu` (`normalized_regno`,`tpuid`),
  KEY `idx_tmt_dataset_regno_lookup` (`dataset_id`,`tpuid`,`change_date`),
  CONSTRAINT `fk_tmt_dataset_regno_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_dataset_relationships` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `concept1` bigint unsigned NOT NULL,
  `concept2` bigint unsigned NOT NULL,
  `change_date` date NOT NULL,
  `level_name1` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL,
  `level_name2` varchar(16) COLLATE utf8mb4_unicode_ci NOT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`,`concept1`,`concept2`),
  KEY `idx_tmt_relationship_reverse` (`concept2`,`concept1`),
  KEY `idx_tmt_relationship_level1` (`level_name1`,`concept1`),
  KEY `idx_tmt_relationship_level2` (`level_name2`,`concept2`),
  KEY `idx_tmt_relationship_change` (`change_date`,`concept1`),
  KEY `idx_tmt_dataset_relationship_reverse` (`dataset_id`,`concept2`,`concept1`),
  CONSTRAINT `fk_tmt_dataset_relationships_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_dataset_subs` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `subsid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`,`subsid`),
  KEY `idx_tmt_subs_change` (`change_date`,`subsid`),
  KEY `idx_tmt_subs_fsn` (`normalized_fsn`),
  KEY `idx_tmt_dataset_subs_lookup` (`dataset_id`,`subsid`),
  CONSTRAINT `fk_tmt_dataset_subs_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_dataset_tp` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tpid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `manufacturer` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_manufacturer` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`,`tpid`),
  KEY `idx_tmt_tp_change` (`change_date`,`tpid`),
  KEY `idx_tmt_tp_fsn` (`normalized_fsn`),
  KEY `idx_tmt_tp_manufacturer` (`normalized_manufacturer`),
  KEY `idx_tmt_dataset_tp_lookup` (`dataset_id`,`tpid`),
  CONSTRAINT `fk_tmt_dataset_tp_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_dataset_tpp` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tppid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `manufacturer` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_manufacturer` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`,`tppid`),
  KEY `idx_tmt_tpp_change` (`change_date`,`tppid`),
  KEY `idx_tmt_tpp_fsn` (`normalized_fsn`),
  KEY `idx_tmt_tpp_manufacturer` (`normalized_manufacturer`),
  KEY `idx_tmt_dataset_tpp_lookup` (`dataset_id`,`tppid`),
  CONSTRAINT `fk_tmt_dataset_tpp_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_dataset_tpu` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tpuid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `manufacturer` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_manufacturer` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`,`tpuid`),
  KEY `idx_tmt_tpu_change` (`change_date`,`tpuid`),
  KEY `idx_tmt_tpu_fsn` (`normalized_fsn`),
  KEY `idx_tmt_tpu_manufacturer` (`normalized_manufacturer`),
  KEY `idx_tmt_dataset_tpu_lookup` (`dataset_id`,`tpuid`),
  CONSTRAINT `fk_tmt_dataset_tpu_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_dataset_vtm` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `vtmid` bigint unsigned NOT NULL,
  `fsn` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `change_date` date NOT NULL,
  `normalized_fsn` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `last_seen_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `synced_at` datetime(3) NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`,`vtmid`),
  KEY `idx_tmt_vtm_change` (`change_date`,`vtmid`),
  KEY `idx_tmt_vtm_fsn` (`normalized_fsn`),
  KEY `idx_tmt_dataset_vtm_lookup` (`dataset_id`,`vtmid`),
  CONSTRAINT `fk_tmt_dataset_vtm_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_publications` (
  `generation` int unsigned NOT NULL,
  `previous_generation` int unsigned NOT NULL,
  `restored_generation` int unsigned DEFAULT NULL,
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `root_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `previous_dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `previous_root_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `undo_dataset_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `action` varchar(12) COLLATE utf8mb4_unicode_ci NOT NULL,
  `evidence_hash` char(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `retained_bytes` bigint unsigned NOT NULL DEFAULT '0',
  `actor_user_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `published_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`generation`),
  KEY `fk_tmt_publication_root` (`root_id`),
  KEY `fk_tmt_publication_undo` (`undo_dataset_id`),
  KEY `idx_tmt_publication_dataset` (`dataset_id`,`generation`),
  CONSTRAINT `fk_tmt_publication_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`),
  CONSTRAINT `fk_tmt_publication_root` FOREIGN KEY (`root_id`) REFERENCES `standard_datasets` (`id`),
  CONSTRAINT `fk_tmt_publication_undo` FOREIGN KEY (`undo_dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `tmt_run_validations` (
  `run_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `policy_version` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `validated_at` datetime(3) NOT NULL,
  `required_checkpoint_count` int unsigned NOT NULL,
  `required_succeeded_count` int unsigned NOT NULL,
  `optional_failure_count` int unsigned NOT NULL,
  `blocking_invariant_count` int unsigned NOT NULL,
  `invariant_evidence` text COLLATE utf8mb4_unicode_ci NOT NULL,
  `gpu_764169_passed` tinyint(1) NOT NULL,
  `ttmt_import_id` char(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `ttmt_content_hash` char(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `ttmt_row_count` int unsigned DEFAULT NULL,
  `evidence_sha256` char(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`run_id`),
  KEY `fk_tmt_run_validation_ttmt_import` (`ttmt_import_id`),
  CONSTRAINT `fk_tmt_run_validation_run` FOREIGN KEY (`run_id`) REFERENCES `tmt_sync_runs` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_tmt_run_validation_ttmt_import` FOREIGN KEY (`ttmt_import_id`) REFERENCES `ttmt_imports` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `standard_releases` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `state` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tmt_dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `ttmt_dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `validation_run_id` char(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `validation_evidence_sha256` char(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `approved_at` datetime(3) DEFAULT NULL,
  `superseded_at` datetime(3) DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_standard_releases_datasets` (`tmt_dataset_id`,`ttmt_dataset_id`),
  KEY `idx_standard_releases_state_created` (`state`,`created_at`),
  KEY `fk_standard_releases_ttmt_dataset` (`ttmt_dataset_id`),
  KEY `fk_standard_releases_validation_run` (`validation_run_id`),
  CONSTRAINT `fk_standard_releases_tmt_dataset` FOREIGN KEY (`tmt_dataset_id`) REFERENCES `standard_datasets` (`id`),
  CONSTRAINT `fk_standard_releases_ttmt_dataset` FOREIGN KEY (`ttmt_dataset_id`) REFERENCES `standard_datasets` (`id`),
  CONSTRAINT `fk_standard_releases_validation_run` FOREIGN KEY (`validation_run_id`) REFERENCES `tmt_run_validations` (`run_id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `standard_dataset_pointers` (
  `pointer_key` varchar(32) COLLATE utf8mb4_unicode_ci NOT NULL,
  `active_release_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`pointer_key`),
  KEY `fk_standard_dataset_pointers_release` (`active_release_id`),
  CONSTRAINT `fk_standard_dataset_pointers_release` FOREIGN KEY (`active_release_id`) REFERENCES `standard_releases` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `ttmt_dataset_products` (
  `dataset_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `ttmtcode` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `activeingredient` text COLLATE utf8mb4_unicode_ci,
  `strength` text COLLATE utf8mb4_unicode_ci,
  `dosageform` text COLLATE utf8mb4_unicode_ci,
  `contvalue` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `contunit` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `dispunit` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `tradename` text COLLATE utf8mb4_unicode_ci,
  `manufacturer` text COLLATE utf8mb4_unicode_ci,
  `fsn` text COLLATE utf8mb4_unicode_ci,
  `status` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `ttmt_type` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `change_date` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `drug_group_nhso` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `nlem` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `registration_number` varchar(160) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(120) COLLATE utf8mb4_unicode_ci NOT NULL,
  `source_import_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `normalized_generic` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_trade` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_manufacturer` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_regno` varchar(160) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`dataset_id`,`ttmtcode`),
  KEY `idx_ttmt_products_status_code` (`status`,`ttmtcode`),
  KEY `idx_ttmt_products_generic` (`normalized_generic`),
  KEY `idx_ttmt_products_trade` (`normalized_trade`),
  KEY `idx_ttmt_products_manufacturer` (`normalized_manufacturer`),
  KEY `idx_ttmt_products_regno` (`normalized_regno`),
  KEY `idx_ttmt_products_import` (`source_import_id`),
  KEY `idx_ttmt_dataset_product_lookup` (`dataset_id`,`status`,`ttmtcode`),
  CONSTRAINT `fk_ttmt_dataset_products_dataset` FOREIGN KEY (`dataset_id`) REFERENCES `standard_datasets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `ttmt_products` (
  `ttmtcode` varchar(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `activeingredient` text COLLATE utf8mb4_unicode_ci,
  `strength` text COLLATE utf8mb4_unicode_ci,
  `dosageform` text COLLATE utf8mb4_unicode_ci,
  `contvalue` varchar(80) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `contunit` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `dispunit` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `tradename` text COLLATE utf8mb4_unicode_ci,
  `manufacturer` text COLLATE utf8mb4_unicode_ci,
  `fsn` text COLLATE utf8mb4_unicode_ci,
  `status` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `ttmt_type` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `change_date` varchar(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `drug_group_nhso` varchar(120) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `nlem` varchar(32) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `registration_number` varchar(160) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `source_version` varchar(120) COLLATE utf8mb4_unicode_ci NOT NULL,
  `source_import_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `normalized_generic` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_trade` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_manufacturer` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `normalized_regno` varchar(160) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`ttmtcode`),
  KEY `idx_ttmt_products_status_code` (`status`,`ttmtcode`),
  KEY `idx_ttmt_products_generic` (`normalized_generic`),
  KEY `idx_ttmt_products_trade` (`normalized_trade`),
  KEY `idx_ttmt_products_manufacturer` (`normalized_manufacturer`),
  KEY `idx_ttmt_products_regno` (`normalized_regno`),
  KEY `idx_ttmt_products_import` (`source_import_id`),
  CONSTRAINT `fk_ttmt_products_import` FOREIGN KEY (`source_import_id`) REFERENCES `ttmt_imports` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `users` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `facility_id` char(36) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `username` varchar(80) COLLATE utf8mb4_unicode_ci NOT NULL,
  `username_normalized` varchar(80) COLLATE utf8mb4_unicode_ci NOT NULL,
  `full_name` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `position_name` varchar(160) COLLATE utf8mb4_unicode_ci NOT NULL,
  `password_hash` varchar(255) COLLATE utf8mb4_unicode_ci NOT NULL,
  `role` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL,
  `status` varchar(24) COLLATE utf8mb4_unicode_ci NOT NULL DEFAULT 'pending',
  `must_change_password` tinyint(1) NOT NULL DEFAULT '0',
  `last_login_at` datetime(3) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_users_username_normalized` (`username_normalized`),
  KEY `idx_users_facility_status` (`facility_id`,`status`),
  CONSTRAINT `fk_users_facility` FOREIGN KEY (`facility_id`) REFERENCES `facilities` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE `sessions` (
  `id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `token_hash` char(64) COLLATE utf8mb4_unicode_ci NOT NULL,
  `user_id` char(36) COLLATE utf8mb4_unicode_ci NOT NULL,
  `expires_at` datetime(3) NOT NULL,
  `revoked_at` datetime(3) DEFAULT NULL,
  `ip_hash` char(64) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `user_agent` varchar(255) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_sessions_token_hash` (`token_hash`),
  KEY `idx_sessions_user_active` (`user_id`,`revoked_at`,`expires_at`),
  CONSTRAINT `fk_sessions_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

INSERT INTO tmt_active_dataset (generation) VALUES (0);
