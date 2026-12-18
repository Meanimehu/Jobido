import { createHash } from 'node:crypto';
import { z } from 'zod';
import { readJobPostingBlocks } from '../datasets/saved-page';
import { readDate } from '../datasets/map';
import { cleanEmployer } from '../employer';
import { findCountry } from '../countries';
import { HttpError, sleep, stripHtml } from '../http';
import { checkPostingUrl, fetchPublicUrl } from '../jobs/posting-url';
import { bindingTokens, crawlDelayMs, OUR_TOKEN, parseRobots, robotsAllows } from '../robots';
import { looksLikeChallenge } from '../watchlist/scan';
import { normalizeUrlKey, storableText } from '../text-utils';
import { t } from '../i18n/t';
import type { NormalizedJob } from '../types';

const MAX_PAGE_BYTES = 2_000_000;
const MAX_ROBOTS_BYTES = 200_000;
const TIMEOUT_MS = 15_000;
const MAX_DESCRIPTION_CHARS = 60_000;
const MIN_DESCRIPTION_CHARS = 100;
const PostingSchema = z.object({
  title: z.string().trim().min(1).max(500),
  description: z.string().max(200_000),
  url: z.string().max(2_000).optional(),
  datePosted: z.unknown().optional(),
  validThrough: z.string().optional(),
  hiringOrganization: z.unknown().optional(),
  jobLocation: z.unknown().optional(),
  jobLocationType: z.unknown().optional(),
  applicantLocationRequirements: z.unknown().optional(),
});
const object = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
const list = (value: unknown): unknown[] => value === undefined || value === null ? [] : Array.isArray(value) ? value : [value];
const text = (value: unknown): string => typeof value === 'string' ? storableText(stripHtml(value)).trim() : '';
const name = (value: unknown): string => text(typeof value === 'string' ? value : object(value).name);

/** No AI and no layout guessing: only complete, current JobPosting records become jobs. */
export function parseStructuredJobs(html: string, pageUrl: string, companyId: number, now = new Date()): NormalizedJob[] {
  if (Buffer.byteLength(html) > MAX_PAGE_BYTES) return [];
  const blocks = readJobPostingBlocks(html);
  const jobs = new Map<string, NormalizedJob>();
  for (const block of blocks) {
    const parsed = PostingSchema.safeParse(block);
    if (!parsed.success) continue;
    const p = parsed.data;
    const expiry = p.validThrough ? Date.parse(p.validThrough) : NaN;
    if (Number.isFinite(expiry) && expiry < now.getTime()) continue;
    const description = text(p.description).slice(0, MAX_DESCRIPTION_CHARS);
    const title = text(p.title);
    if (!title || description.length < MIN_DESCRIPTION_CHARS) continue;
    // A listing page's address cannot identify several different jobs.
    if (!p.url && blocks.length !== 1) continue;
    let rawUrl: string;
    try { rawUrl = new URL(p.url || pageUrl, pageUrl).toString(); } catch { continue; }
    const checked = checkPostingUrl(rawUrl);
    if (!checked.ok) continue;
    checked.url.hash = '';
    const key = normalizeUrlKey(checked.url.toString());
    if (!key || jobs.has(key)) continue;
    const places = list(p.jobLocation).slice(0, 10).map((place) => {
      const address = object(place).address ?? place;
      return typeof address === 'string' ? text(address) : [object(address).addressLocality, object(address).addressRegion, object(address).addressCountry].map(name).filter(Boolean).join(', ');
    }).filter(Boolean);
    const eligible = list(p.applicantLocationRequirements).slice(0, 10).map(name).filter(Boolean);
    const remote = list(p.jobLocationType).includes('TELECOMMUTE');
    const countries = list(p.jobLocation).flatMap((place) => {
      const country = name(object(object(place).address).addressCountry);
      return findCountry(country)?.code ?? [];
    });
    const eligibleCodes = eligible.flatMap((place) => findCountry(place)?.code ?? []);
    const posted = readDate(p.datePosted, now);
    jobs.set(key, {
      companyId,
      externalId: createHash('sha256').update(key).digest('hex'),
      title,
      url: checked.url.toString(),
      description,
      employer: cleanEmployer(name(p.hiringOrganization)) || null,
      location: [...(remote ? ['Remote'] : []), ...places, ...eligible].join(' · ').slice(0, 1_000),
      locationHints: {
        ...(remote ? { workplace: 'REMOTE' as const } : {}),
        ...((remote && eligibleCodes.length > 0) || countries.length > 0 ? { countries: [...new Set(remote && eligibleCodes.length > 0 ? eligibleCodes : countries)] } : {}),
      },
      postedAt: posted ?? now,
      undated: posted === null,
    });
  }
  return [...jobs.values()];
}

interface StructuredPageOptions {
  aiTokens?: readonly string[];
  get?: (url: string) => Promise<Response>;
  robots?: (url: string) => Promise<{ status: number; body: string }>;
  pause?: (ms: number) => Promise<void>;
  now?: Date;
}

/** Bounded body reads, including streams without a Content-Length header. */
async function boundedText(response: Response, limit: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  let expired = false;
  const timeout = setTimeout(() => { expired = true; void reader.cancel().catch(() => undefined); }, TIMEOUT_MS);
  let complete = false;
  try {
    for (;;) {
      const part = await reader.read();
      if (expired) throw new Error(t('structured.timeout'));
      if (part.done) { complete = true; break; }
      bytes += part.value.byteLength;
      if (bytes > limit) throw new Error(t('structured.tooLarge'));
      chunks.push(part.value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } finally {
    clearTimeout(timeout);
    if (!complete) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/** Each check reads robots again, then one public page. No browser, cookies or AI calls. */
export async function fetchStructuredPage(company: { id: number; atsToken: string }, options: StructuredPageOptions = {}): Promise<NormalizedJob[]> {
  const checked = checkPostingUrl(company.atsToken);
  if (!checked.ok) throw new Error(checked.error);
  const url = checked.url;
  const get = options.get ?? ((target: string) => fetchPublicUrl(target, { timeoutMs: TIMEOUT_MS }));
  const robotsUrl = `${url.origin}/robots.txt`;
  let robots: { status: number; body: string };
  if (options.robots) robots = await options.robots(robotsUrl);
  else {
    try {
      const response = await get(robotsUrl);
      robots = { status: response.status, body: await boundedText(response, MAX_ROBOTS_BYTES) };
    } catch (err) {
      if (!(err instanceof HttpError) || (err.status !== 404 && err.status !== 410)) throw err;
      robots = { status: err.status, body: '' };
    }
  }
  const tokens = bindingTokens(options.aiTokens);
  const allowed = robotsAllows(robots.status, robots.body, url.pathname + url.search, tokens);
  if (!allowed.allowed) throw new Error(allowed.reason);
  await (options.pause ?? sleep)(crawlDelayMs(parseRobots(robots.body), OUR_TOKEN) ?? 1_000);
  const response = await get(url.toString());
  if (!response.ok) throw new HttpError(`HTTP ${response.status}`, response.status, url.toString());
  const landed = checkPostingUrl(response.url || url.toString());
  if (!landed.ok) throw new Error(landed.error);
  // Do not turn a configured source into a crawl of a different website.
  if (landed.url.origin !== url.origin) throw new Error(t('structured.redirect'));
  const permission = robotsAllows(robots.status, robots.body, landed.url.pathname + landed.url.search, tokens);
  if (!permission.allowed) throw new Error(permission.reason);
  const html = await boundedText(response, MAX_PAGE_BYTES);
  if (looksLikeChallenge(html)) throw new Error(t('probe.page.botCheck'));
  return parseStructuredJobs(html, landed.url.toString(), company.id, options.now);
}
