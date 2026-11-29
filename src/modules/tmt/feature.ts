type EnvLike = Record<string, string | undefined>;

export function tmtV2BrowserEnabled(env: EnvLike = process.env): boolean {
  return env.TMT_V2_BROWSER_ENABLED === "1";
}

/** Mapping v2 is separately gated because it adds columns after Browser v2. */
export function tmtV2MappingEnabled(env: EnvLike = process.env): boolean {
  return env.TMT_V2_MAPPING_ENABLED === "1";
}

/** Catalog reconciliation is isolated from the browser/mapping rollout. */
export function tmtV2CatalogEnabled(env: EnvLike = process.env): boolean {
  return env.TMT_V2_CATALOG_ENABLED === "1";
}

/** Export v2 remains opt-in until migrations and the Phase 7 cutover are approved. */
export function tmtV2ExportEnabled(env: EnvLike = process.env): boolean {
  return env.TMT_V2_EXPORT_ENABLED === "1";
}

/** Versioned standard releases are opt-in until every consumer path is migrated. */
export function activeStandardReleaseEnabled(env: EnvLike = process.env): boolean {
  return env.ACTIVE_STANDARD_RELEASE_ENABLED === "1";
}

export function independentTmtDatasetsEnabled(env: EnvLike = process.env): boolean {
  return env.TMT_INDEPENDENT_DATASET_ENABLED === "1";
}

/** Stage 03 is rehearsal-only until the generation-pinned consumers are integrated. */
export function tmtAtomicPublicationEnabled(env: EnvLike = process.env): boolean {
  return env.TMT_ATOMIC_PUBLICATION_ENABLED === "1" && independentTmtDatasetsEnabled(env)
    && !activeStandardReleaseEnabled(env) && env.VERCEL_ENV !== "production";
}

export function tmtCandidateControlsEnabled(env: EnvLike = process.env): boolean {
  return env.TMT_CANDIDATE_OPERATIONS_ENABLED === "1"
    && env.VERCEL_ENV === "production"
    && independentTmtDatasetsEnabled(env)
    && !activeStandardReleaseEnabled(env)
    && tmtV2BrowserEnabled(env) && tmtV2MappingEnabled(env) && tmtV2CatalogEnabled(env) && tmtV2ExportEnabled(env);
}
