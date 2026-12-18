/** @jsxImportSource hono/jsx */
import { Hono } from 'hono';
import { prisma } from '../../db';
import { getActiveProfile } from '../../profiles';
import { t } from '../../i18n/t';
import { mutedKeys } from '../../jobs/employer-store';
import { withoutMuted } from '../../employer';
import { KEYWORD_SCAN_LIMIT, KeywordQuerySchema, rankKeywordJobs } from '../keyword-matches';
import { KeywordMatchesPage } from '../pages/keyword-matches';

export const keywordMatchesRoute = new Hono();

keywordMatchesRoute.get('/matches/keywords', async (c) => {
  c.header('Cache-Control', 'no-store');
  const profile = await getActiveProfile();
  const parsed = KeywordQuerySchema.safeParse({
    skills: c.req.query('skills') ?? [...(profile?.stackRequired ?? []), ...(profile?.stackNiceToHave ?? [])].join(', '),
    role: c.req.query('role'), country: c.req.query('country') ?? profile?.countries[0],
    workplace: c.req.query('workplace'), page: c.req.query('page'),
  });
  if (!parsed.success) return c.text(t('http.invalidQuery'), 400);
  const jobs = await prisma.job.findMany({
    where: { forScreening: false, status: { in: ['NEW', 'ALERTED', 'SAVED'] }, ...withoutMuted(await mutedKeys()) },
    select: { id: true, title: true, description: true, employer: true, location: true, workplace: true, countries: true, regions: true, fetchedAt: true, company: { select: { name: true, atsType: true } } },
    orderBy: [{ fetchedAt: 'desc' }, { id: 'desc' }], take: KEYWORD_SCAN_LIMIT + 1,
  });
  const scanned = jobs.slice(0, KEYWORD_SCAN_LIMIT);
  return c.html(<KeywordMatchesPage query={parsed.data} results={rankKeywordJobs(scanned, parsed.data)} scanned={scanned.length} capped={jobs.length > KEYWORD_SCAN_LIMIT} />);
});
