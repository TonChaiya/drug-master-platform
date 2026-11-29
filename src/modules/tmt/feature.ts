import { createHash } from "node:crypto";

type EnvLike = Record<string, string | undefined>;

function canonicalTmtDatabaseTarget(env: EnvLike): boolean {
  const tenant = env.DB_USERNAME?.split(".")[0];
  return env.VERCEL_ENV === "production"
    && env.DB_HOST === "gateway01.ap-southeast-1.prod.aws.tidbcloud.com"
    && env.DB_PORT === "4000" && env.DB_DATABASE === "drug_master_platform" && env.DB_SSL === "true"
    && !!tenant && createHash("sha256").update(tenant).digest("hex")
      === "a3b398df97e026f21e8a39877a4f68150c35b4f95757407c200ce464e8671c44";
}

export function tmtPreparationTarget(env: EnvLike = process.env): boolean {
  return env.TMT_PREPARATION_BOOTSTRAP_ENABLED === "1"
    && env.VERCEL_PROJECT_ID === "prj_j8090iSiEa1QiDViPqJOMlEX7WrU"
    && canonicalTmtDatabaseTarget(env);
}

export function tmtCanonicalProductionTarget(env: EnvLike = process.env): boolean {
  return env.TMT_CANONICAL_PRODUCTION_ENABLED === "1"
    && env.VERCEL_PROJECT_ID === "prj_bfdUsRmmmulbd8HaOukOZj2MAibx"
    && canonicalTmtDatabaseTarget(env);
}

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

export function tmtAtomicPublicationEnabled(env: EnvLike = process.env): boolean {
  return env.TMT_ATOMIC_PUBLICATION_ENABLED === "1" && independentTmtDatasetsEnabled(env)
    && !activeStandardReleaseEnabled(env) && (env.TMT_PREPARATION_BOOTSTRAP_ENABLED === "1"
      || env.TMT_CANONICAL_PRODUCTION_ENABLED === "1"
      ? tmtPreparationTarget(env) || tmtCanonicalProductionTarget(env) : env.VERCEL_ENV !== "production");
}

export function tmtCandidateControlsEnabled(env: EnvLike = process.env): boolean {
  return env.TMT_CANDIDATE_OPERATIONS_ENABLED === "1"
    && env.VERCEL_ENV === "production"
    && (env.TMT_PREPARATION_BOOTSTRAP_ENABLED !== "1" && env.TMT_CANONICAL_PRODUCTION_ENABLED !== "1"
      || tmtAtomicPublicationEnabled(env))
    && independentTmtDatasetsEnabled(env)
    && !activeStandardReleaseEnabled(env)
    && tmtV2BrowserEnabled(env) && tmtV2MappingEnabled(env) && tmtV2CatalogEnabled(env) && tmtV2ExportEnabled(env);
}
