import { z } from 'zod';
import { fetchWithRetry, HttpError, sleep } from '../http';
import { mapHimalayasFeed } from '../fetchers/himalayas';
import { mapRemotiveFeed } from '../fetchers/remotive';
import { adzunaCodeFor, adzunaMarket, adzunaSearchUrl, fetchAdzunaJson, mapAdzunaPage, type AdzunaCredentials } from '../fetchers/adzuna';
import { markClockDated } from '../fetchers/dates';
import type { NormalizedJob } from '../types';
import type { LiveQuery, LiveSource } from './query';

export const LIVE_SOURCE_INFO = {
  himalayas: { name: 'Himalayas', atsType: 'HIMALAYAS' as const, token: 'himalayas', url: 'https://himalayas.app/jobs' },
  remotive: { name: 'Remotive', atsType: 'REMOTIVE' as const, token: 'remotive', url: 'https://remotive.com' },
  adzuna: { name: 'Adzuna', atsType: 'ADZUNA' as const, token: '', url: 'https://www.adzuna.com' },
};
const JobListSchema = z.object({ jobs: z.array(z.unknown()), totalCount: z.number().optional() });
const AdzunaListSchema = z.object({ results: z.array(z.unknown()) });
const MAX_PAGES = 3;
const PAGE_SIZE = 20;
const TIMEOUT_MS = 12_000;
const CACHE_MAX = 20;
const CACHE_MS = { himalayas: 120_000, remotive: 6 * 60 * 60_000, adzuna: 120_000 };
const DAY_MS = 24 * 60 * 60_000;
const cache = new Map<string, { at: number; jobs: NormalizedJob[] }>();
let remotiveReads: number[] = [];

export type SourceState = 'waiting' | 'running' | 'ok' | 'cached' | 'failed' | 'limited' | 'unsupported';
export interface SourceResult { source: LiveSource; state: SourceState; jobs: NormalizedJob[]; checkedAt?: number; status?: number }
export interface ProviderIo {
  json(url: string): Promise<unknown>;
  pause(ms: number): Promise<void>;
}

/** Fixed provider hosts only; no pasted URLs, browser automation or AI calls. */
export async function queryLiveProvider(source: LiveSource, query: LiveQuery, io: ProviderIo, creds?: AdzunaCredentials): Promise<NormalizedJob[]> {
  const jobs: NormalizedJob[] = [];
  if (source === 'himalayas') {
    for (let page = 1; page <= MAX_PAGES; page++) {
      if (page > 1) await io.pause(1_000);
      const params = new URLSearchParams({ q: query.query, limit: String(PAGE_SIZE), page: String(page), ...(query.country ? { country: query.country } : {}) });
      const raw = await io.json(`https://himalayas.app/jobs/api/search?${params}`);
      const parsed = JobListSchema.parse(raw);
      jobs.push(...mapHimalayasFeed(raw, 0));
      if (parsed.jobs.length < PAGE_SIZE || (parsed.totalCount !== undefined && page * PAGE_SIZE >= parsed.totalCount)) break;
    }
  } else if (source === 'remotive') {
    const params = new URLSearchParams({ search: query.query, limit: '100' });
    const raw = await io.json(`https://remotive.com/api/remote-jobs?${params}`);
    JobListSchema.parse(raw);
    jobs.push(...mapRemotiveFeed(raw, 0).slice(0, 100));
  } else {
    const code = adzunaCodeFor(query.country);
    if (!code || !creds) throw new Error('Adzuna search needs a supported country and credentials');
    const url = new URL(adzunaSearchUrl(code, creds));
    url.searchParams.set('what', query.query);
    url.searchParams.set('max_days_old', String(query.days));
    const raw = await io.json(url.toString());
    AdzunaListSchema.parse(raw);
    jobs.push(...mapAdzunaPage(raw, 0, adzunaMarket(code).market));
  }
  return jobs;
}

/** Bounded per-process cache; never relabel a cached response as a fresh fetch. */
export async function readLiveSource(source: LiveSource, query: LiveQuery, creds?: AdzunaCredentials, io?: ProviderIo): Promise<SourceResult> {
  if ((source !== 'adzuna' && query.workplace && query.workplace !== 'REMOTE') || (source === 'adzuna' && (!creds || !adzunaCodeFor(query.country)))) {
    return { source, state: 'unsupported', jobs: [] };
  }
  const key = JSON.stringify([source, query.query.toLowerCase(), source === 'remotive' ? '' : query.country, source === 'adzuna' ? query.days : 0]);
  const now = Date.now();
  const stored = cache.get(key);
  if (stored && now - stored.at < CACHE_MS[source]) return { source, state: 'cached', jobs: stored.jobs, checkedAt: stored.at };
  remotiveReads = remotiveReads.filter((at) => now - at < DAY_MS);
  if (source === 'remotive' && remotiveReads.length >= 4) return { source, state: 'limited', jobs: [] };
  if (source === 'remotive') remotiveReads.push(now);
  try {
    const jobs = await queryLiveProvider(source, query, io ?? {
      json: async (url) => source === 'adzuna'
        ? fetchAdzunaJson(url, creds! as unknown as Record<string, string>)
        : (await fetchWithRetry(url, { timeoutMs: TIMEOUT_MS })).json(),
      pause: sleep,
    }, creds);
    markClockDated(jobs, now);
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value!);
    cache.set(key, { at: now, jobs });
    return { source, state: 'ok', jobs, checkedAt: now };
  } catch (err) {
    // Credentials are query parameters for Adzuna. Never return/log the URL or raw error.
    return { source, state: 'failed', jobs: [], ...(err instanceof HttpError ? { status: err.status } : {}) };
  }
}
