import { atomWithViewerPreference } from "./viewerPreference";

export const buildDiffFitContainedAtom = atomWithViewerPreference(
  "preferences.diffFit.contained",
  true,
);
