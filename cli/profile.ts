import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

export type LearnerLevel = 'foundation' | 'standard' | 'advanced';
export type PreferredLanguage = 'auto' | 'zh-CN' | 'zh-TW' | 'en';

export interface LearnerProfile {
  configured: boolean;
  grade: string;
  level: LearnerLevel;
  language: PreferredLanguage;
  notes: string;
  updatedAt?: string;
}

export const DEFAULT_PROFILE: LearnerProfile = {
  configured: false,
  grade: '',
  level: 'standard',
  language: 'auto',
  notes: '',
};

export function profileConfigPath(): string {
  return process.env.BLACKBOARD_SKILL_PROFILE_CONFIG
    || process.env.SOCRAMIND_PROFILE_CONFIG
    || join(homedir(), '.blackboard-skill', 'profile.json');
}

export async function loadLearnerProfile(): Promise<LearnerProfile> {
  try {
    const raw = await readFile(profileConfigPath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<LearnerProfile>;
    return {
      configured: Boolean(parsed.configured),
      grade: typeof parsed.grade === 'string' ? parsed.grade : '',
      level: parsed.level === 'foundation' || parsed.level === 'advanced' ? parsed.level : 'standard',
      language: parsed.language === 'zh-CN' || parsed.language === 'zh-TW' || parsed.language === 'en' ? parsed.language : 'auto',
      notes: typeof parsed.notes === 'string' ? parsed.notes : '',
      updatedAt: parsed.updatedAt,
    };
  } catch {
    return { ...DEFAULT_PROFILE };
  }
}

export async function saveLearnerProfile(patch: Partial<LearnerProfile>): Promise<LearnerProfile> {
  const current = await loadLearnerProfile();
  const next: LearnerProfile = {
    configured: patch.configured ?? true,
    grade: patch.grade !== undefined ? patch.grade : current.grade,
    level: patch.level ?? current.level,
    language: patch.language ?? current.language,
    notes: patch.notes !== undefined ? patch.notes : current.notes,
    updatedAt: new Date().toISOString(),
  };
  const path = profileConfigPath();
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(next, null, 2) + '\n', 'utf8');
  return next;
}

export async function resetLearnerProfile(): Promise<LearnerProfile> {
  try {
    await rm(profileConfigPath(), { force: true });
  } catch {
    // ignore
  }
  return { ...DEFAULT_PROFILE };
}
