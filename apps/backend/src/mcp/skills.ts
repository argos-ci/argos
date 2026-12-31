/**
 * The published Argos skills (`src/skills/registry.ts`), served through the MCP
 * skills extension (SEP-2640, `io.modelcontextprotocol/skills`). See the README.
 */
import { isUtf8 } from "node:buffer";
import {
  skillEntry,
  SkillsExtension,
  type Skill as SkillEntry,
  type SkillSource,
} from "@modelcontextprotocol/server/ext/skills";
import mime from "mime";

import logger from "@/logger";
import { getSkills, type Skill } from "@/skills/registry";

import { SHARED_CACHE_HINT } from "./cache";

/** Keyed on the skill objects, which the registry replaces when it reloads. */
const entries = new WeakMap<Skill, Promise<SkillEntry | null>>();

/**
 * The entry clients list, with the digest of every file. `null` for a skill
 * breaking the Agent Skills rules (a description over 1024 characters, a name
 * that is not its directory's), which clients would refuse.
 */
function getEntry(skill: Skill): Promise<SkillEntry | null> {
  let entry = entries.get(skill);
  if (!entry) {
    entry = skillEntry(skill.name, Object.fromEntries(skill.files)).catch(
      (error: unknown) => {
        logger.warn({ error }, `Skill ${skill.name} left out of skills/list`);
        return null;
      },
    );
    entries.set(skill, entry);
  }
  return entry;
}

async function getEntries(): Promise<SkillEntry[]> {
  const skills = await getSkills();
  const all = await Promise.all(skills.map(getEntry));
  return all.filter((entry) => entry !== null);
}

/** The file a URI path names, or no file when its encoding is malformed. */
function decodePath(pathname: string): string {
  try {
    return decodeURIComponent(pathname.slice(1));
  } catch {
    return "";
  }
}

const source: SkillSource = {
  list: async () => ({ skills: await getEntries() }),
  get: async (uri) => (await getEntries()).find((entry) => entry.uri === uri),
  read: async (uri) => {
    const { host, pathname } = new URL(uri);
    const path = decodePath(pathname);
    const skill = (await getSkills()).find((skill) => skill.name === host);
    const content = skill?.files.get(path);
    if (!content) {
      return undefined;
    }
    const mimeType = mime.getType(path) ?? "application/octet-stream";
    return isUtf8(content)
      ? { text: content.toString("utf8"), mimeType }
      : { bytes: content, mimeType };
  },
  listResources: async () => {
    // A listing failure degrades to "no skills" instead of erroring the whole
    // resources/list call.
    const skills = await getSkills().catch(() => []);
    return skills.map((skill) => ({
      uri: `skill://${skill.name}/SKILL.md`,
      name: skill.name,
      description: skill.description,
      mimeType: "text/markdown",
    }));
  },
};

/**
 * Shared by every server: they are created per request, so the skills are only
 * loaded once a client asks for them, never with the server.
 */
export const skillsExtension = new SkillsExtension({
  source,
  cacheHint: SHARED_CACHE_HINT,
});
