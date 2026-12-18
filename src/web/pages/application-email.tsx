/** @jsxImportSource hono/jsx */
import type { FC } from 'hono/jsx';
import { t } from '../../i18n/t';
import { Layout } from '../layout';
import { Button, Card, Field, Hint, Input, Notice, PageHeader, SectionTitle, Select, Textarea } from '../ui';
import { EMAIL_BODY_MAX, EMAIL_SUBJECT_MAX, EMAIL_TEMPLATES, type EmailFields, type EmailJob } from '../application-email';
import { safeHref } from '../format';

export interface ApplicationEmailProps {
  job: EmailJob;
  fields: EmailFields;
  preview?: { gmailUrl: string } | null;
  error?: 'invalid' | 'unfinished' | 'tooLong' | null;
}

export const ApplicationEmailPage: FC<ApplicationEmailProps> = ({ job, fields, preview, error }) => (
  <Layout title={t('email.title')} active="jobs">
    <PageHeader title={t('email.title')} back={{ href: `/jobs/${job.id}`, label: t('email.back') }}>
      <span translate="no">{job.title}{job.company ? ` · ${job.company}` : ''}{job.location ? ` · ${job.location}` : ''}</span>
    </PageHeader>
    <div class="mb-4"><Notice tone="warn">{t('email.handoff')}</Notice></div>
    {error && <div class="mb-4" role="alert"><Notice tone="danger">{t(`email.error.${error}`)}</Notice></div>}
    <div class="grid items-start gap-4 xl:grid-cols-2">
      <Card>
        <SectionTitle>{t('email.draft')}</SectionTitle>
        <form id="application-email-form" method="post" action={`/jobs/${job.id}/email`} class="space-y-4">
          <Field label={t('email.template')}>
            <Select name="template" aria-label={t('email.template')}>
              {EMAIL_TEMPLATES.map((template) => <option value={template} selected={template === fields.template}>{t(`email.template.${template === 'follow-up' ? 'followUp' : template}`)}</option>)}
            </Select>
          </Field>
          <div class="grid gap-4 sm:grid-cols-2">
            <Field label={t('email.name')}>
              <Input name="name" value={fields.name} maxlength="100" autocomplete="name" />
            </Field>
            <Field label={t('email.recipientName')}>
              <Input name="recipientName" value={fields.recipientName} maxlength="100" />
            </Field>
          </div>
          <Field label={t('email.recipient')} hint={t('email.contactHint')}>
            <Input type="email" name="recipient" aria-label={t('email.recipient')} value={fields.recipient} maxlength="254" />
          </Field>
          <div class="space-y-2">
            <Button variant="secondary" name="action" value="template" formnovalidate>{t('email.useTemplate')}</Button>
            <Hint>{t('email.replaceHint')}</Hint>
          </div>
          <Field label={t('email.subject')}>
            <Input name="subject" value={fields.subject} maxlength={EMAIL_SUBJECT_MAX} />
          </Field>
          <Field label={t('email.body')}>
            <Textarea name="body" aria-label={t('email.body')} rows={15} maxlength={EMAIL_BODY_MAX}>{fields.body}</Textarea>
          </Field>
          <Button name="action" value="preview">{t('email.preview')}</Button>
          <Hint>{t('email.private')}</Hint>
        </form>
      </Card>
      <div class="space-y-4">
        <Card>
          <SectionTitle>{t('email.preview')}</SectionTitle>
          {preview ? (
            <div id="email-reviewed" class="space-y-4">
              <Hint>{t('email.reviewedHint')}</Hint>
              <dl class="space-y-2 text-sm">
                <div><dt class="font-medium">{t('email.recipient')}</dt><dd class="break-words" translate="no">{fields.recipient}</dd></div>
                <div><dt class="font-medium">{t('email.subject')}</dt><dd class="break-words" translate="no">{fields.subject}</dd></div>
              </dl>
              <div id="email-preview-body" class="whitespace-pre-wrap break-words rounded-md border border-line p-4 text-sm" translate="no">{fields.body}</div>
              <Button id="email-gmail-link" href={preview.gmailUrl} target="_blank" rel="noopener noreferrer">{t('email.openGmail')}</Button>
              <Hint>{t('email.attach')}</Hint>
            </div>
          ) : <Hint>{t('email.previewHint')}</Hint>}
          <p id="email-stale" hidden role="status" class="text-sm text-warn">{t('email.stale')}</p>
        </Card>
        <Card>
          <SectionTitle>{t('email.website')}</SectionTitle>
          <Hint class="mb-3">{t('email.websiteHint')}</Hint>
          {safeHref(job.url) && <Button href={safeHref(job.url)!} target="_blank" rel="noopener noreferrer" variant="secondary">{t('email.openPosting')}</Button>}
          <div class="mt-3"><Button href={`/jobs/${job.id}`} variant="secondary">{t('email.back')}</Button></div>
        </Card>
      </div>
    </div>
    <script type="module" src="/static/application-email.mjs" />
  </Layout>
);
