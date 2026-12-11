import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PACKAGE_NAME = 'blackboard-skill';
const REGISTRY_URL = `https://registry.npmjs.org/${PACKAGE_NAME}/latest`;
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;

export interface UpdateCache {
  lastCheckedAt: number;
  latestVersion: string;
}

export interface UpdateInfo {
  current: string;
  latest: string | null;
  hasUpdate: boolean;
  fromCache: boolean;
}

export function updateCachePath(): string {
  return process.env.BLACKBOARD_SKILL_UPDATE_CACHE
    || join(homedir(), '.blackboard-skill', 'update-check.json');
}

export async function readCurrentVersion(): Promise<string> {
  const here = fileURLToPath(new URL('.', import.meta.url));
  const pkgPath = here.includes('/dist/cli/')
    ? join(here, '..', '..', '..', 'package.json')
    : join(here, '..', 'package.json');
  try {
    const raw = await readFile(pkgPath, 'utf8');
    const parsed = JSON.parse(raw) as { version?: string };
    return parsed.version || '0.0.0';
  } catch {
    return '0.0.0';
  }
}

export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.replace(/^v/, '').split('.').map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i += 1) {
    if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  }
  return 0;
}

async function readCache(): Promise<UpdateCache | null> {
  try {
    const raw = await readFile(updateCachePath(), 'utf8');
    const parsed = JSON.parse(raw) as Partial<UpdateCache>;
    if (typeof parsed.lastCheckedAt === 'number' && typeof parsed.latestVersion === 'string') {
      return { lastCheckedAt: parsed.lastCheckedAt, latestVersion: parsed.latestVersion };
    }
  } catch {
    // ignore missing/corrupt cache
  }
  return null;
}

async function writeCache(cache: UpdateCache): Promise<void> {
  try {
    const path = updateCachePath();
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, JSON.stringify(cache, null, 2) + '\n', 'utf8');
  } catch {
    // ignore write failures
  }
}

export async function checkForUpdate(options: { force?: boolean; timeoutMs?: number } = {}): Promise<UpdateInfo> {
  const current = await readCurrentVersion();
  if (process.env.BLACKBOARD_SKILL_NO_UPDATE_CHECK === '1') {
    return { current, latest: null, hasUpdate: false, fromCache: true };
  }

  const cached = await readCache();
  const now = Date.now();
  if (!options.force && cached && now - cached.lastCheckedAt < CHECK_INTERVAL_MS) {
    return {
      current,
      latest: cached.latestVersion,
      hasUpdate: compareSemver(cached.latestVersion, current) > 0,
      fromCache: true,
    };
  }

  try {
    const res = await fetch(REGISTRY_URL, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(options.timeoutMs ?? 2000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as { version?: string };
    const latest = typeof data.version === 'string' ? data.version : null;
    if (latest) {
      await writeCache({ lastCheckedAt: now, latestVersion: latest });
      return {
        current,
        latest,
        hasUpdate: compareSemver(latest, current) > 0,
        fromCache: false,
      };
    }
  } catch {
    // Offline or registry unreachable: silently skip without blocking the user.
  }

  return {
    current,
    latest: cached?.latestVersion ?? null,
    hasUpdate: cached ? compareSemver(cached.latestVersion, current) > 0 : false,
    fromCache: true,
  };
}

export function formatUpdateNotice(info: UpdateInfo): string | null {
  if (!info.hasUpdate || !info.latest) return null;
  return `[blackboard-skill] 发现新版本 v${info.latest}（当前 v${info.current}），运行 \`blackboard-skill update\` 可一键升级 CLI 与 Skill。`;
}

function runCommand(cmd: string, args: string[]): Promise<number> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' });
    child.on('exit', (code) => resolve(code ?? 1));
    child.on('error', () => resolve(1));
  });
}

export async function runSelfUpdate(targetFlag?: string): Promise<boolean> {
  console.log(`正在从官方 npm 源更新 ${PACKAGE_NAME}@latest ...`);
  const installArgs = ['install', '-g', `${PACKAGE_NAME}@latest`, '--registry=https://registry.npmjs.org'];
  const npmCode = await runCommand('npm', installArgs);

  const skillArgs = ['install-skill', ...(targetFlag ? ['--target', targetFlag] : [])];
  let skillCode: number;
  if (npmCode === 0) {
    console.log('全局 CLI 更新成功，正在同步最新 Skill 文件...');
    skillCode = await runCommand(PACKAGE_NAME, skillArgs);
  } else {
    console.log('全局安装未成功（可能是权限限制），改用 npx 拉取最新版同步 Skill 文件...');
    skillCode = await runCommand('npx', ['-y', '--registry=https://registry.npmjs.org', `${PACKAGE_NAME}@latest`, ...skillArgs]);
  }

  if (skillCode === 0) {
    const latestInfo = await checkForUpdate({ force: true });
    if (latestInfo.latest) {
      await writeCache({ lastCheckedAt: Date.now(), latestVersion: latestInfo.latest });
    }
    return true;
  }
  return false;
}
