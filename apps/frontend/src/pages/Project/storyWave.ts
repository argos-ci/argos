/** A wave in place of randomness, so every run of the story draws the same. */
export function getWave(index: number) {
  return Math.sin(index * 1.7) * 0.6 + Math.sin(index * 0.6) * 0.4;
}
