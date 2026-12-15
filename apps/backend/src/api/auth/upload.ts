import type { AuthProjectPayload, AuthProjectSource } from "@/auth/payload";
import { boom } from "@/util/error";

import { assertAuthAttributes } from "./project";

/**
 * Check a bearer may add to or finalize what CI uploaded, a build or a test
 * run: a bearer bound to a commit only writes uploads of that commit, and a
 * tokenless bearer, which only takes naming an in-progress run of a public
 * repository, only writes uploads another tokenless bearer created. Binding
 * it to its own run would add nothing: run ids are public too.
 */
export function assertAuthCanWriteUpload(
  auth: AuthProjectPayload,
  upload: {
    commit: string;
    authSource: AuthProjectSource | null;
    /** What the upload is, as the error names it: "build", "test run". */
    noun: string;
  },
): void {
  assertAuthAttributes(auth, { sha: upload.commit });
  if (
    auth.source === "github-actions-tokenless" &&
    upload.authSource !== "github-actions-tokenless"
  ) {
    throw boom(
      403,
      `Tokenless authentication cannot change a ${upload.noun} created with a project API key or a GitHub Actions OIDC token. Use the one that created it.`,
    );
  }
}
