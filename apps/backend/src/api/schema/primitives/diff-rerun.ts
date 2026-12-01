import { DiffConfigSchema } from "@argos/schemas/diff";
import { assertNever } from "@argos/util/assertNever";
import { z } from "zod";

import type { DiffRerun } from "@/database/models";

const DiffRerunStatusSchema = z
  .enum(["pending", "running", "complete", "error"])
  .meta({
    description:
      "`pending` until a worker picks the rerun up, `running` while it compares, then `complete` or `error`.",
  });

const DiffRerunSnapshotSchema = z
  .object({
    id: z.string().meta({
      description: "The snapshot's ID, the one the build's diffs list.",
    }),
    name: z.string().meta({ description: "Name of the snapshot." }),
    changedBefore: z.boolean().meta({
      description: "Whether the build reports the snapshot as changed.",
    }),
    changed: z.boolean().nullable().meta({
      description:
        "Whether the snapshot would be reported as changed with the rerun's `diff`. `null` when it could not be compared: see `outcome`.",
    }),
    outcome: z.enum(["compared", "unavailable", "too-large"]).meta({
      description:
        "`compared`, `unavailable` when an image of the pair is no longer in storage, or `too-large` when the pair takes more memory than a rerun allows.",
    }),
    score: z.number().nullable().meta({
      description:
        "Share of the image that differs with the rerun's `diff`, from 0 to 1.",
    }),
    detectors: z
      .array(
        z.object({
          reported: z.boolean().meta({
            description: "Whether this detector fired.",
          }),
          score: z.number().meta({
            description:
              "Share of the image over the detector's `colorThreshold`, from 0 to 1.",
          }),
        }),
      )
      .nullable()
      .meta({
        description:
          "What each detector saw, in the order of the `diff` settings' detectors (a preset's included).",
      }),
  })
  .meta({ id: "DiffRerunSnapshot", description: "A snapshot compared again" });

export const DiffRerunSchema = z
  .object({
    id: z.string(),
    status: DiffRerunStatusSchema,
    diff: DiffConfigSchema,
    total: z.number().nullable().meta({
      description:
        "Snapshots whose image differs from its baseline: the ones other settings could report differently. `null` until the rerun completes.",
    }),
    skipped: z.number().nullable().meta({
      description:
        "Snapshots left out once the rerun reached its limit of 100. `null` until the rerun completes.",
    }),
    snapshots: z.array(DiffRerunSnapshotSchema).nullable().meta({
      description:
        "The snapshots compared again, changes first. `null` until the rerun completes.",
    }),
    createdAt: z.string().meta({ description: "Date the rerun was created." }),
  })
  .meta({
    id: "DiffRerun",
    description:
      "A build's comparisons run again with other diff settings, without changing the build.",
  });

function getStatus(
  jobStatus: DiffRerun["jobStatus"],
): z.infer<typeof DiffRerunStatusSchema> {
  switch (jobStatus) {
    case "pending":
      return "pending";
    case "progress":
      return "running";
    case "complete":
      return "complete";
    case "error":
    case "aborted":
      return "error";
    default:
      assertNever(jobStatus);
  }
}

export function serializeDiffRerun(
  rerun: DiffRerun,
): z.infer<typeof DiffRerunSchema> {
  const { result } = rerun;
  return {
    id: rerun.id,
    status: getStatus(rerun.jobStatus),
    diff: rerun.diffConfig,
    total: result?.total ?? null,
    skipped: result?.skipped ?? null,
    snapshots:
      result?.snapshots.map((snapshot) => ({
        id: snapshot.screenshotDiffId,
        name: snapshot.name,
        changedBefore: snapshot.changedBefore,
        changed:
          snapshot.outcome === "compared" && snapshot.score !== null
            ? snapshot.score > 0
            : null,
        outcome: snapshot.outcome,
        score: snapshot.score,
        detectors: snapshot.detectors,
      })) ?? null,
    createdAt: rerun.createdAt,
  };
}
