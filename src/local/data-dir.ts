import fs from 'node:fs';
import path from 'node:path';

/** Moves the data folder: a second install, a disk with more room, a CI runner. */
export const DATA_DIR_ENV = 'JOBIDO_DATA_DIR';
export const LEGACY_DATA_DIR_ENV = 'APPLYPACK_DATA_DIR';
const LEGACY_APP_DIR = 'ApplyPack';
const LEGACY_LOCK_FILE = 'applypack.pid';

/**
 * Where a local install keeps its database, logs and lock: the system's own
 * place for application data, so a fresh clone or a new ZIP finds the data
 * the last one left (ADR 0054). Pure: the caller passes platform, env, home.
 */
export function dataDirFor(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string {
  const override = env[DATA_DIR_ENV]?.trim();
  if (override) return override;
  if (platform === 'win32') {
    return path.win32.join(env.APPDATA || path.win32.join(home, 'AppData', 'Roaming'), 'Jobido');
  }
  if (platform === 'darwin') return path.posix.join(home, 'Library', 'Application Support', 'Jobido');
  return path.posix.join(env.XDG_DATA_HOME || path.posix.join(home, '.local', 'share'), 'jobido');
}

function legacyDefaultDataDir(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string {
  if (platform === 'win32') {
    return path.win32.join(env.APPDATA || path.win32.join(home, 'AppData', 'Roaming'), LEGACY_APP_DIR);
  }
  if (platform === 'darwin') return path.posix.join(home, 'Library', 'Application Support', LEGACY_APP_DIR);
  return path.posix.join(env.XDG_DATA_HOME || path.posix.join(home, '.local', 'share'), LEGACY_APP_DIR.toLowerCase());
}

function processIsAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (typeof error !== 'object' || error === null || !('code' in error)) throw error;
    if (error.code === 'EPERM') return true;
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

function refuseLiveDataFolderMove(source: string): void {
  for (const lock of [path.join(source, LEGACY_LOCK_FILE), path.join(source, 'postgres', 'postmaster.pid')]) {
    if (!fs.existsSync(lock)) continue;
    const pid = Number(fs.readFileSync(lock, 'utf8').split(/\r?\n/, 1)[0]);
    if (Number.isSafeInteger(pid) && pid > 0 && processIsAlive(pid)) {
      throw new Error(`Cannot migrate Jobido data while process ${pid} may be using it. Stop the running app and try again.`);
    }
  }
}

/** Moves a prior data folder once, without overwriting an existing Jobido folder. */
export function resolveDataDir(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, home: string): string {
  const destination = path.resolve(dataDirFor(platform, env, home));
  const candidates = [env[LEGACY_DATA_DIR_ENV]?.trim(), legacyDefaultDataDir(platform, env, home)]
    .filter((p): p is string => Boolean(p))
    .map((p) => path.resolve(p));
  const sources = [...new Set(candidates)].filter((p) => p !== destination && fs.existsSync(p));

  if (sources.length === 0) return destination;
  if (sources.length > 1 || fs.existsSync(destination)) {
    throw new Error('Both a previous data folder and the Jobido data folder exist. Choose the folder to use and set JOBIDO_DATA_DIR before starting.');
  }

  const source = sources[0]!;
  if (!fs.statSync(source).isDirectory()) throw new Error(`The previous data location is not a folder: ${source}`);
  const nested = path.relative(source, destination);
  if (nested !== '' && !nested.startsWith(`..${path.sep}`) && nested !== '..' && !path.isAbsolute(nested)) {
    throw new Error('JOBIDO_DATA_DIR cannot point inside the previous data folder.');
  }
  refuseLiveDataFolderMove(source);
  fs.mkdirSync(path.dirname(destination), { recursive: true, mode: 0o700 });
  try {
    fs.renameSync(source, destination);
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT' && fs.existsSync(destination)) {
      return destination;
    }
    throw error;
  }
  return destination;
}

/** The files a local install keeps inside its data folder. */
export function localPaths(dataDir: string) {
  return {
    pgdata: path.join(dataDir, 'postgres'),
    state: path.join(dataDir, 'db.json'),
    lock: path.join(dataDir, 'jobido.pid'),
    stopRequest: path.join(dataDir, 'stop-requested'),
    postgresLog: path.join(dataDir, 'logs', 'postgres.log'),
    initdbPassword: path.join(dataDir, 'initdb-password'),
    snapshots: path.join(dataDir, 'snapshots'),
  };
}
