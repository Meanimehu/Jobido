/** @jsxImportSource hono/jsx */
import { Hono } from 'hono';
import { z } from 'zod';
import { getActiveProfile } from '../../profiles';
import { getSourceKeys } from '../../settings';
import { resolveSourceKeys } from '../../source-keys';
import { adzunaCodeFor, type AdzunaCredentials } from '../../fetchers/adzuna';
import { LiveQuerySchema } from '../../live-search/query';
import { LIVE_SOURCE_INFO } from '../../live-search/providers';
import { prisma, retryOnUniqueViolation } from '../../db';
import { processNormalizedJobs, emptyProcessStats } from '../../jobs/process-jobs';
import { getLiveSearchRun, liveResultAt, startLiveSearch } from '../live-search-runs';
import { LiveSearchPage } from '../pages/live-search';
import { t } from '../../i18n/t';

export const liveSearchRoute = new Hono();
liveSearchRoute.use('/jobs/search*', async (c, next) => { c.header('Cache-Control', 'no-store'); await next(); });

async function props() {
  const [profile, keys] = await Promise.all([getActiveProfile(), getSourceKeys()]);
  return {
    defaults: { query: '', skills: [...(profile?.stackRequired ?? [])].join(', '), country: profile?.countries[0] ?? 'IN', workplace: '' as const, days: 30, sources: ['himalayas'] as const },
    adzunaReady: resolveSourceKeys('ADZUNA', keys) !== null,
  };
}

liveSearchRoute.get('/jobs/search', async (c) => c.html(<LiveSearchPage {...await props()} />));
liveSearchRoute.post('/jobs/search', async (c) => {
  const form = await c.req.parseBody({ all: true });
  const sources = typeof form.sources === 'string' ? [form.sources] : form.sources;
  const parsed = LiveQuerySchema.safeParse({ ...form, sources });
  if (!parsed.success) return c.html(<LiveSearchPage {...await props()} error="invalid" />, 400);
  const keys = await getSourceKeys();
  const creds = resolveSourceKeys('ADZUNA', keys) as unknown as AdzunaCredentials | null;
  if (parsed.data.sources.includes('adzuna') && (!creds || !adzunaCodeFor(parsed.data.country))) {
    return c.html(<LiveSearchPage {...await props()} defaults={parsed.data} error="adzuna" />, 400);
  }
  const run = startLiveSearch(parsed.data, creds ?? undefined);
  return c.redirect(`/jobs/search/runs/${run.id}`, 303);
});
liveSearchRoute.get('/jobs/search/runs/:id', async (c) => {
  const run = getLiveSearchRun(c.req.param('id'));
  if (!run) return c.text(t('live.expired'), 404);
  return c.html(<LiveSearchPage {...await props()} defaults={run.query} run={run} />);
});
liveSearchRoute.post('/jobs/search/runs/:id/add', async (c) => {
  const run = getLiveSearchRun(c.req.param('id'));
  if (!run) return c.text(t('live.expired'), 404);
  const index = z.coerce.number().int().min(0).max(99).safeParse((await c.req.parseBody()).index);
  const selected = index.success ? liveResultAt(run, index.data) : null;
  if (!selected) return c.text(t('http.invalidQuery'), 400);
  const info = LIVE_SOURCE_INFO[selected.source];
  const token = selected.source === 'adzuna' ? adzunaCodeFor(run.query.country)! : info.token;
  const company = await retryOnUniqueViolation(() => prisma.company.upsert({
    where: { atsType_atsToken: { atsType: info.atsType, atsToken: token } },
    create: { name: info.name, atsType: info.atsType, atsToken: token, careerUrl: info.url, active: false },
    update: {},
  }));
  const job = { ...selected.result.job, companyId: company.id, handPicked: true };
  const stats = emptyProcessStats();
  await processNormalizedJobs([{ job, companyName: info.name, source: { atsType: info.atsType, atsToken: token } }], [], stats, { classify: false, classifierMode: 'single' });
  const stored = await prisma.job.findUniqueOrThrow({ where: { companyId_externalId: { companyId: company.id, externalId: job.externalId } } });
  return c.redirect(`/jobs/${stored.id}`, 303);
});
