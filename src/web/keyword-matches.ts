import { z } from 'zod';
import { isCountryCode } from '../countries';
import { placesOverlap } from '../filter';

export const KEYWORD_SCAN_LIMIT = 5000;
export const KEYWORD_PAGE_SIZE = 20;
const MAX_SKILLS = 30;

export const KeywordQuerySchema = z.object({
  skills: z.string().trim().max(1000).default(''),
  role: z.string().trim().max(100).default(''),
  country: z.string().refine((s) => s === '' || isCountryCode(s)).default(''),
  workplace: z.enum(['', 'REMOTE', 'HYBRID', 'ONSITE']).default(''),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
export type KeywordQuery = z.infer<typeof KeywordQuerySchema>;

/** Explicit spelling aliases, not AI or semantic inference. */
const ALIASES: Record<string, string[]> = {
  node: ['node', 'node.js', 'nodejs', 'node js'],
  nodejs: ['node', 'node.js', 'nodejs', 'node js'],
  react: ['react', 'react.js', 'reactjs', 'react js'],
  reactjs: ['react', 'react.js', 'reactjs', 'react js'],
  express: ['express', 'express.js', 'expressjs'],
  expressjs: ['express', 'express.js', 'expressjs'],
  javascript: ['javascript', 'java script'],
  typescript: ['typescript', 'type script'],
  postgres: ['postgres', 'postgresql'],
  postgresql: ['postgres', 'postgresql'],
  mongo: ['mongo', 'mongodb', 'mongo db'],
  mongodb: ['mongo', 'mongodb', 'mongo db'],
};
const skillKey = (s: string): string => s.toLowerCase().replace(/[\s._-]+/g, '');
const escaped = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function keywordSkills(input: string): string[] {
  const seen = new Set<string>();
  return input.split(/[,;\n]+/).map((s) => s.trim()).filter((skill) => {
    const key = skillKey(skill);
    const canonical = ALIASES[key]?.[0] ?? key;
    if (!skill || seen.has(canonical)) return false;
    seen.add(canonical);
    return true;
  }).slice(0, MAX_SKILLS);
}

function contains(text: string, term: string): boolean {
  return new RegExp(`(?:^|[^\\p{L}\\p{N}_+#])${escaped(term)}(?=$|[^\\p{L}\\p{N}_+#])`, 'iu').test(text);
}

export interface KeywordJob {
  id: number;
  title: string;
  description: string;
  countries: string[];
  regions: string[];
  workplace: string;
  fetchedAt: Date;
}

/** Coverage counts words present, not eligibility, required experience or hiring probability. */
export function rankKeywordJobs<T extends KeywordJob>(jobs: readonly T[], query: KeywordQuery): { job: T; matched: string[]; missing: string[] }[] {
  const skills = keywordSkills(query.skills);
  if (skills.length === 0) return [];
  return jobs.flatMap((job) => {
    if (query.country && !placesOverlap(job, { countries: [query.country], regions: [] })) return [];
    if (query.workplace && job.workplace !== query.workplace) return [];
    if (query.role && !contains(job.title, query.role)) return [];
    const text = `${job.title}\n${job.description}`;
    const matched = skills.filter((skill) => (ALIASES[skillKey(skill)] ?? [skill]).some((alias) => contains(text, alias)));
    if (matched.length === 0) return [];
    return [{ job, matched, missing: skills.filter((skill) => !matched.includes(skill)) }];
  }).sort((a, b) => b.matched.length - a.matched.length || b.job.fetchedAt.getTime() - a.job.fetchedAt.getTime() || b.job.id - a.job.id);
}

export function keywordHref(query: KeywordQuery, page: number): string {
  return `/matches/keywords?${new URLSearchParams({ skills: query.skills, role: query.role, country: query.country, workplace: query.workplace, page: String(page) })}`;
}
