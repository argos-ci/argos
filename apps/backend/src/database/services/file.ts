import { File } from "@/database/models";

export async function getUnknownFileKeys(keys: string[]): Promise<string[]> {
  if (keys.length === 0) {
    return [];
  }
  const existingFiles = await File.query().select("key").whereIn("key", keys);
  const existingKeys = new Set(existingFiles.map((file) => file.key));
  return Array.from(new Set(keys.filter((key) => !existingKeys.has(key))));
}
