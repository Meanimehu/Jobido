import { z } from 'zod';
import { isCountryCode } from '../countries';
import { parseLocation } from '../location';
import { placesOverlap } from '../filter';
import { normalizeUrlKey, storableText } from '../text-utils';
import { checkPostingUrl } from '../jobs/posting-url';
import { keywordSkills, rankKeywordJobs } from '../web/keyword-matches';
import type { NormalizedJob } from '../types';

const DAY_MS = 86_400_000;
const MAX_RESULTS = 100;

export const LIVE_SOURCES = ['himalayas', 'remotive', 'adzuna'] as const;
export type LiveSource = typeof LIVE_SOURCES[number];
export const LiveQuerySchema = z.object({
  query: z.string().trim().min(2).max(100),
  skills: z.string().trim().max(1_000).default(''),
  country: z.string().refine((s) => s === '' || isCountryCode(s)).default(''),
  workplace: z.enum(['', 'REMOTE', 'HYBRID', 'ONSITE']).default(''),
  days: z.coerce.number().int().refine((n) => [7, 30, 90].includes(n)).default(30),
  sources: z.array(z.enum(LIVE_SOURCES)).min(1).max(3).transform((s) => [...new Set(s)]),
});
export type LiveQuery = z.infer<typeof LiveQuerySchema>;
export interface LiveResult { source: LiveSource; job: NormalizedJob; matched: string[]; missing: string[] }

/** Provider search first; deterministic location, age and optional skill checks after it. */
export function liveResults(items: { source: LiveSource; job: NormalizedJob }[], query: LiveQuery, now = new Date()): LiveResult[] {
  const seen = new Set<string>();
  const wanted = keywordSkills(query.skills);
  const kept: LiveResult[] = [];
  for (const item of items) {
    if (item.job.url.length > 2_000 || storableText(item.job.url) !== item.job.url) continue;
    const job = { ...item.job, title: storableText(item.job.title).slice(0, 500), description: storableText(item.job.description).slice(0, 60_000), location: storableText(item.job.location).slice(0, 1_000), url: item.job.url, externalId: storableText(item.job.externalId), employer: item.job.employer ? storableText(item.job.employer).slice(0, 500) : null };
    if (!job.title.trim() || !job.description.trim() || !job.externalId.trim()) continue;
    if (!checkPostingUrl(job.url).ok) continue;
    const place = parseLocation(job.location, job.locationHints);
    if (query.country && !placesOverlap(place, { countries: [query.country], regions: [] })) continue;
    if (query.workplace && place.workplace !== query.workplace) continue;
    const date = job.postedAt.getTime();
    if (!job.undated && (!Number.isFinite(date) || date > now.getTime() + DAY_MS || date < now.getTime() - query.days * DAY_MS)) continue;
    const key = normalizeUrlKey(job.url);
    if (!key || seen.has(key)) continue;
    const ranked = wanted.length ? rankKeywordJobs([{ ...job, ...place, id: 0, fetchedAt: job.postedAt }], { skills: query.skills, role: '', country: '', workplace: '', page: 1 })[0] : null;
    if (wanted.length && !ranked) continue;
    seen.add(key);
    kept.push({ source: item.source, job, matched: ranked?.matched ?? [], missing: ranked?.missing ?? [] });
  }
  return kept.sort((a, b) => b.matched.length - a.matched.length || Number(!!a.job.undated) - Number(!!b.job.undated) || b.job.postedAt.getTime() - a.job.postedAt.getTime()).slice(0, MAX_RESULTS);
}
