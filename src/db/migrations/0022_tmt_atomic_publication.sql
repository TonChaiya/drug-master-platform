CREATE TABLE tmt_candidate_layouts (
  dataset_id CHAR(36) NOT NULL PRIMARY KEY,
  storage_kind VARCHAR(12) NOT NULL,
  base_root_id CHAR(36) NULL,
  patch_hash CHAR(64) NULL,
  seal_hash CHAR(64) NULL,
  retained_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
  CONSTRAINT fk_tmt_layout_candidate FOREIGN KEY (dataset_id) REFERENCES standard_datasets(id),
  CONSTRAINT fk_tmt_layout_root FOREIGN KEY (base_root_id) REFERENCES standard_datasets(id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE tmt_dataset_imagelist (
  dataset_id CHAR(36) NOT NULL,
  tpuid BIGINT UNSIGNED NOT NULL,
  change_date DATE NOT NULL,
  fsn_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  fsn TEXT NOT NULL,
  source_version VARCHAR(32) NOT NULL,
  synced_at DATETIME(3) NOT NULL,
  PRIMARY KEY (dataset_id,tpuid,change_date,fsn_hash),
  CONSTRAINT fk_tmt_imagelist_dataset FOREIGN KEY (dataset_id) REFERENCES standard_datasets(id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE tmt_publications (
  generation INT UNSIGNED NOT NULL PRIMARY KEY,
  previous_generation INT UNSIGNED NOT NULL,
  restored_generation INT UNSIGNED NULL,
  dataset_id CHAR(36) NOT NULL,
  root_id CHAR(36) NOT NULL,
  previous_dataset_id CHAR(36) NOT NULL,
  previous_root_id CHAR(36) NOT NULL,
  undo_dataset_id CHAR(36) NULL,
  action VARCHAR(12) NOT NULL,
  evidence_hash CHAR(64) NOT NULL,
  retained_bytes BIGINT UNSIGNED NOT NULL DEFAULT 0,
  actor_user_id CHAR(36) NOT NULL,
  published_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT fk_tmt_publication_dataset FOREIGN KEY (dataset_id) REFERENCES standard_datasets(id),
  CONSTRAINT fk_tmt_publication_root FOREIGN KEY (root_id) REFERENCES standard_datasets(id),
  CONSTRAINT fk_tmt_publication_undo FOREIGN KEY (undo_dataset_id) REFERENCES standard_datasets(id),
  KEY idx_tmt_publication_dataset (dataset_id,generation)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE tmt_dataset_raw_nlem (
  dataset_id CHAR(36) NOT NULL,
  tpuid BIGINT UNSIGNED NOT NULL, fsn TEXT NOT NULL, nlem VARCHAR(32) COLLATE utf8mb4_bin NOT NULL, change_date DATE NOT NULL,
  source_version VARCHAR(32) NOT NULL, synced_at DATETIME(3) NOT NULL, created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (dataset_id,tpuid,change_date,nlem), KEY idx_tmt_nlem_tpu_change (tpuid, change_date), KEY idx_tmt_nlem_value_tpu (nlem, tpuid),
  KEY idx_tmt_dataset_raw_nlem_lookup (dataset_id,tpuid,change_date), CONSTRAINT fk_tmt_dataset_raw_nlem_dataset FOREIGN KEY (dataset_id) REFERENCES standard_datasets(id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE tmt_dataset_raw_atc (
  dataset_id CHAR(36) NOT NULL,
  tpuid BIGINT UNSIGNED NOT NULL, fsn TEXT NOT NULL, atc VARCHAR(32) COLLATE utf8mb4_bin NOT NULL, change_date DATE NOT NULL,
  source_version VARCHAR(32) NOT NULL, synced_at DATETIME(3) NOT NULL, created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (dataset_id,tpuid,change_date,atc), KEY idx_tmt_atc_tpu_change (tpuid, change_date), KEY idx_tmt_atc_value_tpu (atc, tpuid),
  KEY idx_tmt_dataset_raw_atc_lookup (dataset_id,tpuid,change_date), CONSTRAINT fk_tmt_dataset_raw_atc_dataset FOREIGN KEY (dataset_id) REFERENCES standard_datasets(id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE tmt_dataset_raw_regno (
  dataset_id CHAR(36) NOT NULL,
  tpuid BIGINT UNSIGNED NOT NULL, fsn TEXT NOT NULL, regno VARCHAR(160) COLLATE utf8mb4_bin NOT NULL, normalized_regno VARCHAR(160) NOT NULL, change_date DATE NOT NULL,
  source_version VARCHAR(32) NOT NULL, synced_at DATETIME(3) NOT NULL, created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (dataset_id,tpuid,change_date,regno), KEY idx_tmt_regno_tpu_change (tpuid, change_date), KEY idx_tmt_regno_value_tpu (normalized_regno, tpuid),
  KEY idx_tmt_dataset_raw_regno_lookup (dataset_id,tpuid,change_date), CONSTRAINT fk_tmt_dataset_raw_regno_dataset FOREIGN KEY (dataset_id) REFERENCES standard_datasets(id)
) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
