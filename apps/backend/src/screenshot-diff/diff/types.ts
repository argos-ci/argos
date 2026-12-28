import type { Shift, ShiftAlignment, WordChange } from "@argos-ci/iris";

/** A mask written to disk, to be stored under its hash. */
export type DiffMaskFile = {
  path: string;
  contentType: string;
  width: number;
  height: number;
  /** SHA-256 of the file: the key it is stored under. */
  sha256: string;
};

export type DiffResult = {
  score: number;
  file?: DiffMaskFile & {
    /** Equal for diffs that look alike: ignore rules are keyed on it. */
    fingerprint: string;
  };
  /** Content that moved rather than changed, when it explains part of the mask. */
  layoutShift?: Omit<Shift, "alignment"> | undefined;
  /**
   * The two images of `layoutShift` lined up, with the mask of the rows as
   * they are paired, when it was asked for and the images can be.
   */
  alignment?:
    | (Pick<ShiftAlignment, "height" | "base" | "head"> & {
        file: DiffMaskFile;
      })
    | undefined;
  /**
   * Texts some words of which changed, when they were asked for. What they
   * hide is in the mask of `alignment` when there is one, in `file` otherwise.
   */
  wordChanges?: WordChange[] | undefined;
};
