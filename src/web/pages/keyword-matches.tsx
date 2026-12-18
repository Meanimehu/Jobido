/** @jsxImportSource hono/jsx */
import type { FC } from 'hono/jsx';
import { COUNTRIES } from '../../countries';
import { t } from '../../i18n/t';
import { hiringName } from '../../employer';
import { Layout } from '../layout';
import { Button, Card, Field, Hint, Input, Notice, PageHeader, SectionTitle, Select, Tag, Textarea } from '../ui';
import { keywordHref, keywordSkills, KEYWORD_PAGE_SIZE, KEYWORD_SCAN_LIMIT, type KeywordJob, type KeywordQuery, rankKeywordJobs } from '../keyword-matches';

export interface KeywordPageJob extends KeywordJob {
  employer: string | null;
  company: { name: string; atsType: string };
  location: string;
}

export const KeywordMatchesPage: FC<{
  query: KeywordQuery;
  results: ReturnType<typeof rankKeywordJobs<KeywordPageJob>>;
  scanned: number;
  capped: boolean;
}> = ({ query, results, scanned, capped }) => {
  const totalPages = Math.max(1, Math.ceil(results.length / KEYWORD_PAGE_SIZE));
  const page = Math.min(query.page, totalPages);
  const shown = results.slice((page - 1) * KEYWORD_PAGE_SIZE, page * KEYWORD_PAGE_SIZE);
  const hasSkills = keywordSkills(query.skills).length > 0;
  return (
    <Layout title={t('keywords.title')} active="jobs">
      <PageHeader title={t('keywords.title')} back={{ href: '/jobs', label: t('nav.jobs') }}>
        {t('keywords.intro')}
      </PageHeader>
      <div class="mb-4"><Notice tone="ok">{t('keywords.explain')}</Notice></div>
      <Card class="mb-4">
        <form method="get" action="/matches/keywords" class="space-y-4">
          <Field label={t('keywords.skills')} hint={t('keywords.skillsHint')}>
            <Textarea name="skills" aria-label={t('keywords.skills')} rows={2} maxlength={1000} required>{query.skills}</Textarea>
          </Field>
          <div class="grid gap-4 sm:grid-cols-3">
            <Field label={t('keywords.role')}><Input name="role" maxlength={100} value={query.role} /></Field>
            <Field label={t('keywords.country')}>
              <Select name="country" aria-label={t('keywords.country')}>
                <option value="" selected={!query.country}>{t('keywords.any')}</option>
                {COUNTRIES.map((country) => <option value={country.code} selected={query.country === country.code} translate="no">{country.name}</option>)}
              </Select>
            </Field>
            <Field label={t('keywords.workplace')}>
              <Select name="workplace" aria-label={t('keywords.workplace')}>
                <option value="" selected={!query.workplace}>{t('keywords.any')}</option>
                {(['REMOTE', 'HYBRID', 'ONSITE'] as const).map((value) => <option value={value} selected={query.workplace === value}>{t(`keywords.${value}`)}</option>)}
              </Select>
            </Field>
          </div>
          <Button>{t('keywords.find')}</Button>
          <Hint>{t('keywords.filterHint')}</Hint>
        </form>
      </Card>
      <div class="mb-4 flex flex-wrap gap-3">
        <Button href="/welcome?step=search" variant="secondary">{t('keywords.fetch')}</Button>
        <Button href="/jobs/new" variant="secondary">{t('jobs.pasteAJob')}</Button>
      </div>
      {capped && <Notice tone="warn">{t('keywords.cap', { n: KEYWORD_SCAN_LIMIT })}</Notice>}
      <div class="mb-4"><Hint>{t('keywords.count', { results: results.length, scanned })}</Hint></div>
      {!hasSkills && <Card><Hint>{t('keywords.enter')}</Hint></Card>}
      {hasSkills && results.length === 0 && <Card><Hint>{scanned === 0 ? t('keywords.noJobs') : t('keywords.noMatches')}</Hint></Card>}
      <div class="space-y-4">
        {shown.map(({ job, matched, missing }) => (
          <Card>
            <SectionTitle><a class="underline" href={`/jobs/${job.id}`} translate="no">{job.title}</a></SectionTitle>
            <p class="mb-3 text-sm" translate="no">{hiringName(job.employer, job.company) ?? t('job.companyNotNamed')} · {job.location}</p>
            <p class="mb-2 text-sm font-medium">{t('keywords.coverage', { matched: matched.length, total: matched.length + missing.length })}</p>
            <div class="mb-2 flex flex-wrap gap-2">{matched.map((skill) => <Tag tone="ok"><span translate="no">{skill}</span></Tag>)}</div>
            {missing.length > 0 && <p class="mb-3 text-sm">{t('keywords.absent')} <span translate="no">{missing.join(', ')}</span></p>}
            <div class="flex flex-wrap gap-3">
              <Button href={`/jobs/${job.id}`} variant="secondary">{t('keywords.view')}</Button>
              <Button href={`/jobs/${job.id}/email`} variant="secondary">{t('email.prepare')}</Button>
            </div>
          </Card>
        ))}
      </div>
      {totalPages > 1 && <nav class="mt-4 flex items-center gap-4" aria-label={t('keywords.pages')}>
        {page > 1 && <Button variant="secondary" href={keywordHref(query, page - 1)}>{t('keywords.previous')}</Button>}
        <span>{t('keywords.page', { page, total: totalPages })}</span>
        {page < totalPages && <Button variant="secondary" href={keywordHref(query, page + 1)}>{t('keywords.next')}</Button>}
      </nav>}
    </Layout>
  );
};
