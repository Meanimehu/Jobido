import { z } from 'zod';

/** Application messages are plain text, built only from facts the person can review. */
export const EMAIL_TEMPLATES = ['application', 'follow-up', 'introduction'] as const;
export const EMAIL_SUBJECT_MAX = 200;
export const EMAIL_BODY_MAX = 6000;
const MAX_COMPOSE_URL = 14000;
const MAX_NAME = 100;

export const EmailFieldsSchema = z.object({
  template: z.enum(EMAIL_TEMPLATES),
  recipient: z.string().trim().max(254),
  name: z.string().trim().max(MAX_NAME).refine((s) => !/[\r\n\u0000-\u001f]/.test(s)),
  recipientName: z.string().trim().max(MAX_NAME).refine((s) => !/[\r\n\u0000-\u001f]/.test(s)),
  subject: z.string().trim().max(EMAIL_SUBJECT_MAX).refine((s) => !/[\r\n\u0000-\u001f]/.test(s)),
  body: z.string().trim().max(EMAIL_BODY_MAX).refine((s) => !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(s)),
});

export type EmailFields = z.infer<typeof EmailFieldsSchema>;
export interface EmailJob {
  id: number;
  title: string;
  company: string | null;
  url: string;
  location: string;
  recruiterContact: string | null;
}

/** Only a complete stored email is prefilled. A name, missing contact or guessed address stays blank. */
export function recruiterEmail(contact: string | null): string {
  const parsed = z.email().safeParse(contact?.trim());
  return parsed.success ? parsed.data : '';
}

export function templateMessage(job: EmailJob, fields: Pick<EmailFields, 'template' | 'name' | 'recipientName'>): Pick<EmailFields, 'subject' | 'body'> {
  // Posting titles are outside text: keep them on one line, even in a subject or a greeting.
  const title = job.title.replace(/[\r\n\u0000-\u001f]+/g, ' ').trim();
  const company = job.company?.replace(/[\r\n\u0000-\u001f]+/g, ' ').trim();
  const role = company ? `${title} at ${company}` : title;
  const greeting = fields.recipientName ? `Hello ${fields.recipientName},` : 'Hello hiring team,';
  const signature = fields.name || '[Your name]';
  const posting = /^https?:\/\//i.test(job.url) ? `\n\nJob posting: ${job.url}` : '';
  const message = fields.template === 'follow-up'
    ? { subject: `Following up: ${title}`, body: `I'm following up regarding the ${role} position. Could you share any updates on the hiring process or the next steps?\n\nThank you for your time.` }
    : fields.template === 'introduction'
      ? { subject: `Enquiry about ${title}`, body: `I came across the ${role} opening and would like to learn more about the opportunity. Could you point me to the right person or the preferred way to apply?\n\nThank you for your guidance.` }
      : { subject: `Application for ${title}`, body: `I'd like to apply for the ${role} position. I'd welcome the opportunity to discuss how my background could contribute to your team.\n\nPlease let me know if there is any additional information I should provide.` };
  return {
    subject: message.subject.slice(0, EMAIL_SUBJECT_MAX),
    body: `${greeting}\n\n${message.body}${posting}\n\nBest regards,\n${signature}`,
  };
}

/** Review validates on the server. No call here contacts Gmail or changes application status. */
export function reviewEmail(input: unknown): { ok: true; fields: EmailFields; gmailUrl: string } | { ok: false; error: 'invalid' | 'unfinished' | 'tooLong' } {
  const parsed = EmailFieldsSchema.extend({
    recipient: z.email().max(254),
    name: EmailFieldsSchema.shape.name.min(1),
    subject: EmailFieldsSchema.shape.subject.min(1),
    body: EmailFieldsSchema.shape.body.min(1),
  }).safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid' };
  // Browser form submission uses CRLF; HTML previews use LF. Keep the preview
  // and Gmail payload identical rather than carrying two newline conventions.
  const fields = { ...parsed.data, body: parsed.data.body.replace(/\r\n?/g, '\n') };
  if (fields.body.includes('[Your name]')) return { ok: false, error: 'unfinished' };
  const params = new URLSearchParams({ view: 'cm', fs: '1', to: fields.recipient, su: fields.subject, body: fields.body });
  const gmailUrl = `https://mail.google.com/mail/?${params}`;
  if (gmailUrl.length > MAX_COMPOSE_URL) return { ok: false, error: 'tooLong' };
  return { ok: true, fields, gmailUrl };
}
