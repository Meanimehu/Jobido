import { randomUUID } from 'node:crypto';
import { liveResults, type LiveQuery, type LiveResult, type LiveSource } from '../live-search/query';
import { readLiveSource, type SourceResult } from '../live-search/providers';
import type { AdzunaCredentials } from '../fetchers/adzuna';

export interface LiveSearchRun {
  id: string;
  query: LiveQuery;
  startedAt: number;
  done: boolean;
  sources: SourceResult[];
  results: LiveResult[];
  error?: boolean;
}
const TTL_MS = 30 * 60_000;
const MAX_RUNS = 20;
const runs = new Map<string, LiveSearchRun>();

export function getLiveSearchRun(id: string): LiveSearchRun | null {
  const run = runs.get(id);
  return run && Date.now() - run.startedAt < TTL_MS ? run : null;
}

/** One live search at a time; credentials stay in its closure, never the run or page. */
export function startLiveSearch(query: LiveQuery, creds?: AdzunaCredentials, read: typeof readLiveSource = readLiveSource): LiveSearchRun {
  for (const [id, run] of runs) {
    if (Date.now() - run.startedAt >= TTL_MS) runs.delete(id);
    else if (!run.done) return run;
  }
  if (runs.size >= MAX_RUNS) runs.delete(runs.keys().next().value!);
  const run: LiveSearchRun = { id: randomUUID(), query, startedAt: Date.now(), done: false, sources: query.sources.map((source) => ({ source, state: 'waiting', jobs: [] })), results: [] };
  runs.set(run.id, run);
  void execute(run, read, creds);
  return run;
}

async function execute(run: LiveSearchRun, read: typeof readLiveSource, creds?: AdzunaCredentials): Promise<void> {
  try {
    await Promise.all(run.query.sources.map(async (source, i) => {
      run.sources[i] = { source, state: 'running', jobs: [] };
      try { run.sources[i] = await read(source, run.query, creds); }
      catch { run.sources[i] = { source, state: 'failed', jobs: [] }; }
    }));
    run.results = liveResults(run.sources.flatMap((result) => result.jobs.map((job) => ({ source: result.source, job }))), run.query);
  } catch {
    run.error = true;
  } finally {
    run.done = true;
  }
}

/** A completed run is immutable: a submitted index cannot shift while another source answers. */
export function liveResultAt(run: LiveSearchRun, index: number): { source: LiveSource; result: LiveResult } | null {
  if (!run.done || !Number.isInteger(index) || index < 0) return null;
  const result = run.results[index];
  return result ? { source: result.source, result } : null;
}
