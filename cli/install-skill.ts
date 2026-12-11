import { cp, mkdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export type SkillHost = 'claude' | 'agents' | 'workbuddy' | 'cursor';

export interface InstallSkillOptions {
  homeDir?: string;
  targets?: SkillHost[];
  skillSrcDir?: string;
}

export interface InstallSkillResult {
  source: string;
  installed: { host: SkillHost; dest: string }[];
}

export function defaultSkillSrcDir(): string {
  const here = fileURLToPath(new URL('.', import.meta.url));
  if (here.includes('/dist/cli/')) return join(here, '..', '..', '..', 'skill');
  return join(here, '..', 'skill');
}

async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

export async function installSkill(options: InstallSkillOptions = {}): Promise<InstallSkillResult> {
  const home = options.homeDir ?? homedir();
  const source = options.skillSrcDir ?? defaultSkillSrcDir();

  const hostRoots: Record<SkillHost, string> = {
    claude: join(home, '.claude'),
    agents: join(home, '.agents'),
    workbuddy: join(home, '.workbuddy-ai'),
    cursor: join(home, '.cursor'),
  };

  let hosts: SkillHost[];
  if (options.targets && options.targets.length > 0) {
    hosts = options.targets;
  } else {
    const detected: SkillHost[] = [];
    for (const host of ['claude', 'agents', 'workbuddy', 'cursor'] as SkillHost[]) {
      if (await exists(hostRoots[host])) detected.push(host);
    }
    hosts = detected.length > 0 ? detected : ['agents', 'claude'];
  }

  const installed: { host: SkillHost; dest: string }[] = [];
  for (const host of hosts) {
    const dest = join(hostRoots[host], 'skills', 'blackboard-skill');
    await mkdir(join(hostRoots[host], 'skills'), { recursive: true });
    await cp(source, dest, { recursive: true, force: true });
    installed.push({ host, dest });
  }

  return { source, installed };
}
