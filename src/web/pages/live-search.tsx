/** @jsxImportSource hono/jsx */
import type { FC } from 'hono/jsx';
import { COUNTRIES } from '../../countries';
import { adzunaCodeFor } from '../../fetchers/adzuna';
import { LIVE_SOURCES, type LiveQuery } from '../../live-search/query';
import { LIVE_SOURCE_INFO } from '../../live-search/providers';
import { t } from '../../i18n/t';
import { Layout } from '../layout';
import { Button, Card, Disclosure, Field, Hint, Input, Notice, PageHeader, Select, Tag } from '../ui';
import { safeHref, formatRelative, formatDate } from '../format';
import type { LiveSearchRun } from '../live-search-runs';
import { AdzunaLabel } from './attribution';

type Defaults = Omit<LiveQuery, 'sources'> & { sources: readonly string[] };
export const LiveSearchPage: FC<{ defaults: Defaults; adzunaReady: boolean; run?: LiveSearchRun; error?: 'invalid' | 'adzuna' }> = ({ defaults, adzunaReady, run, error }) => {
  const running = !!run && !run.done;
  const allFailed = run?.done && run.sources.every((s) => !['ok', 'cached'].includes(s.state));
  return (
    <Layout title={t('live.title')} active="liveSearch" refresh={running ? 2 : undefined}>
      <PageHeader title={t('live.title')}>{t('live.intro')}</PageHeader>
      {error && <div role="alert" class="mb-4"><Notice tone="danger">{t(`live.error.${error}`)}</Notice></div>}
      <Card class="mb-4">
        <form method="post" action="/jobs/search" class="space-y-4">
          <Field label={t('live.query')} hint={t('live.queryHint')}>
            <Input name="query" aria-label={t('live.query')} required minlength={2} maxlength={100} value={defaults.query} />
          </Field>
          <Field label={t('keywords.skills')} hint={t('live.skillsHint')}>
            <Input name="skills" maxlength={1000} value={defaults.skills} />
          </Field>
          <div class="grid gap-4 sm:grid-cols-3">
            <Field label={t('keywords.country')}>
              <Select name="country" aria-label={t('keywords.country')}>
                <option value="" selected={!defaults.country}>{t('keywords.any')}</option>
                {COUNTRIES.map((country) => <option value={country.code} selected={defaults.country === country.code} translate="no">{country.name}</option>)}
              </Select>
            </Field>
            <Field label={t('keywords.workplace')}>
              <Select name="workplace">
                <option value="" selected={!defaults.workplace}>{t('keywords.any')}</option>
                {(['REMOTE', 'HYBRID', 'ONSITE'] as const).map((value) => <option value={value} selected={defaults.workplace === value}>{t(`keywords.${value}`)}</option>)}
              </Select>
            </Field>
            <Field label={t('live.age')}>
              <Select name="days">{[7, 30, 90].map((days) => <option value={String(days)} selected={defaults.days === days}>{t('live.days', { n: days })}</option>)}</Select>
            </Field>
          </div>
          <fieldset class="space-y-2">
            <legend class="mb-2 text-sm font-medium">{t('live.sources')}</legend>
            {LIVE_SOURCES.map((source) => <label class="flex items-center gap-2 text-sm">
              <input type="checkbox" name="sources" value={source} checked={defaults.sources.includes(source)} disabled={source === 'adzuna' && !adzunaReady} />
              <span translate="no">{LIVE_SOURCE_INFO[source].name}</span>
              <span class="text-ink-muted">{t(source === 'adzuna' ? 'live.keyRequired' : source === 'remotive' ? 'live.delayed' : 'live.remoteSource')}</span>
            </label>)}
          </fieldset>
          <Hint>{t('live.keyHint')} <a href="/settings?tab=sources" class="underline">{t('live.configure')}</a></Hint>
          <Button disabled={running}>{t(running ? 'live.running' : 'live.start')}</Button>
        </form>
      </Card>
      <div class="mb-4"><Hint>{t('live.freshness')}</Hint></div>
      {run && <>
        <Card class="mb-4">
          <p class="mb-3 font-medium">{t(running ? 'live.running' : 'live.summary', { read: run.sources.reduce((n, s) => n + s.jobs.length, 0), shown: run.results.length })}</p>
          <ul class="space-y-2">{run.sources.map((result) => <li class="flex flex-wrap items-center gap-2 text-sm">
            <span translate="no">{LIVE_SOURCE_INFO[result.source].name}</span>
            <Tag tone={result.state === 'failed' ? 'danger' : result.state === 'ok' || result.state === 'cached' ? 'ok' : 'neutral'}>{t(`live.state.${result.state}`)}</Tag>
            {result.status && <span translate="no">HTTP {result.status}</span>}
            {result.checkedAt && <span class="text-ink-muted">{t('live.checked', { when: formatRelative(new Date(result.checkedAt)) })}</span>}
          </li>)}</ul>
        </Card>
        {(run.error || allFailed) && <div class="mb-4"><Notice tone="danger">{t('live.failedAll')}</Notice></div>}
        {run.done && !allFailed && run.results.length === 0 && <Card><Hint>{t('live.noResults')}</Hint></Card>}
        {run.done && run.results.length > 0 && <div class="mb-4"><Hint>{t('live.addHint')}</Hint></div>}
        {run.done && <div class="space-y-4">{run.results.map(({ source, job, matched, missing }, index) => <Card>
          <h2 class="mb-1 break-words text-entity" translate="no">{job.title}</h2>
          <p class="mb-2 break-words text-sm" translate="no">{job.employer ?? t('job.companyNotNamed')} · {job.location}</p>
          <div class="mb-3 flex flex-wrap gap-3 text-sm text-ink-muted">
            <a href={safeHref(job.url) ?? undefined} target="_blank" rel="noopener noreferrer" class="underline" translate="no">{LIVE_SOURCE_INFO[source].name}</a>
            <span>{job.undated ? t('live.dateUnknown') : formatDate(job.postedAt)}</span>
            {source === 'adzuna' && adzunaCodeFor(run.query.country) && <AdzunaLabel market={adzunaCodeFor(run.query.country)!} />}
          </div>
          {matched.length > 0 && <div class="mb-3">
            <p class="mb-2 text-sm">{t('keywords.coverage', { matched: matched.length, total: matched.length + missing.length })}</p>
            <div class="flex flex-wrap gap-2">{matched.map((skill) => <Tag tone="ok"><span translate="no">{skill}</span></Tag>)}</div>
            {missing.length > 0 && <p class="mt-2 text-sm">{t('keywords.absent')} <span translate="no">{missing.join(', ')}</span></p>}
          </div>}
          <Disclosure summary={t('live.details')}><p class="my-3 whitespace-pre-wrap break-words text-sm" translate="no">{job.description}</p></Disclosure>
          <div class="mt-3 flex flex-wrap gap-3">
            <form method="post" action={`/jobs/search/runs/${run.id}/add`}>
              <input type="hidden" name="index" value={index} />
              <Button>{t('live.add')}</Button>
            </form>
            {safeHref(job.url) && <Button variant="secondary" href={safeHref(job.url)!} target="_blank" rel="noopener noreferrer">{t('email.openPosting')}</Button>}
          </div>
        </Card>)}</div>}
      </>}
    </Layout>
  );
};
