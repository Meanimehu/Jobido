/** @jsxImportSource hono/jsx */
import { Hono } from 'hono';
import { prisma } from '../../db';
import { hiringName } from '../../employer';
import { t } from '../../i18n/t';
import { EmailFieldsSchema, recruiterEmail, reviewEmail, templateMessage, type EmailFields, type EmailJob } from '../application-email';
import { ApplicationEmailPage } from '../pages/application-email';
import { idParam } from '../params';

export const applicationEmailRoute = new Hono();

async function loadJob(id: number): Promise<EmailJob | null> {
  const job = await prisma.job.findFirst({
    where: { id, forScreening: false },
    select: { id: true, title: true, employer: true, url: true, location: true, recruiterContact: true, company: { select: { name: true, atsType: true } } },
  });
  return job ? { ...job, company: hiringName(job.employer, job.company) } : null;
}

function initialFields(job: EmailJob): EmailFields {
  const identity = { template: 'application' as const, name: '', recipientName: '' };
  return { ...identity, recipient: recruiterEmail(job.recruiterContact), ...templateMessage(job, identity) };
}

applicationEmailRoute.use('/jobs/:id/email', async (c, next) => {
  // A reviewed message contains contact details; browser or proxy caches must not retain it.
  c.header('Cache-Control', 'no-store');
  await next();
});

applicationEmailRoute.get('/jobs/:id/email', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const job = await loadJob(id);
  if (!job) return c.notFound();
  return c.html(<ApplicationEmailPage job={job} fields={initialFields(job)} />);
});

applicationEmailRoute.post('/jobs/:id/email', async (c) => {
  const id = idParam(c.req.param('id'));
  if (!Number.isFinite(id)) return c.text(t('http.badId'), 400);
  const job = await loadJob(id);
  if (!job) return c.notFound();
  const body = await c.req.parseBody();
  const parsed = EmailFieldsSchema.safeParse(body);
  if (!parsed.success) {
    // Preserve editable text after refusal; files and repeated fields are never rendered as text.
    const fields = initialFields(job);
    for (const key of ['recipient', 'name', 'recipientName', 'subject', 'body'] as const) {
      if (typeof body[key] === 'string') fields[key] = body[key].slice(0, key === 'body' ? 6000 : key === 'subject' ? 200 : key === 'recipient' ? 254 : 100);
    }
    return c.html(<ApplicationEmailPage job={job} fields={fields} error="invalid" />, 400);
  }
  const fields = parsed.data;
  if (body.action === 'template') {
    return c.html(<ApplicationEmailPage job={job} fields={{ ...fields, ...templateMessage(job, fields) }} />);
  }
  if (body.action !== 'preview') return c.text(t('http.invalidQuery'), 400);
  const reviewed = reviewEmail(fields);
  if (!reviewed.ok) return c.html(<ApplicationEmailPage job={job} fields={fields} error={reviewed.error} />, 400);
  return c.html(<ApplicationEmailPage job={job} fields={reviewed.fields} preview={{ gmailUrl: reviewed.gmailUrl }} />);
});
