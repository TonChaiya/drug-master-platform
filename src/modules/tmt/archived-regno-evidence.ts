import { tmtPreparationTarget } from "./feature";

// Stage 06 source archive, compared against the original failed Full candidate.
// Digest covers sorted [TPUID, latest date, sorted normalized value set] tuples.
const evidence = {
  candidateId: "05a78b7f-4493-43d0-945e-f001e78dcb72",
  baselineId: "7dbe9e39-6c19-4b1b-bf7f-3d7e98884305",
  archiveManifest: "d4b8496ae7a4d6f43b11dca01b0c428f2945944c9365f158b7ee83a0e9efc616",
  conflictDigest: "2a079c234b60be2ca849f8731a0d8ac377ac11096ec6850b0f0cf6ac92c0e1fc",
} as const;

export function archivedRegNoEvidence(job: {
  dataset_id: string; base_dataset_id: string; base_generation: number; mode: string; version: string;
}) {
  return job.dataset_id === evidence.candidateId && job.base_dataset_id === evidence.candidateId
    && Number(job.base_generation) === 0 && job.mode === "full" && job.version === "20261116"
    && tmtPreparationTarget() ? evidence : undefined;
}
