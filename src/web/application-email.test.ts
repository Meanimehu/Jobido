import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { EmailFieldsSchema, recruiterEmail, reviewEmail, templateMessage, type EmailFields, type EmailJob } from './application-email';

const job: EmailJob = { id: 42, title: 'React & Node.js Engineer', company: 'Example Labs', location: 'Remote', url: 'https://example.com/jobs/42?team=web', recruiterContact: null };
const fields: EmailFields = {
  template: 'application', recipient: 'hiring@example.com', name: 'Karan', recipientName: 'Alex',
  ...templateMessage(job, { template: 'application', name: 'Karan', recipientName: 'Alex' }),
};

describe('application email templates', () => {
  it('uses the stored company and role with the supplied names, without inventing experience', () => {
    assert.match(fields.subject, /React & Node.js Engineer/);
    assert.match(fields.body, /Hello Alex,/);
    assert.match(fields.body, /React & Node.js Engineer at Example Labs/);
    assert.match(fields.body, /Best regards,\nKaran$/);
    assert.match(fields.body, /https:\/\/example.com\/jobs\/42/);
    assert.doesNotMatch(fields.body, /years|expert|attached|already applied/i);
  });

  it('offers distinct follow-up and introduction messages', () => {
    const followUp = templateMessage(job, { ...fields, template: 'follow-up' });
    const intro = templateMessage(job, { ...fields, template: 'introduction' });
    assert.match(followUp.body, /updates on the hiring process/);
    assert.match(intro.body, /preferred way to apply/);
  });

  it('does not mistake an unnamed company for its job-board source', () => {
    const result = templateMessage({ ...job, company: null }, fields);
    assert.match(result.body, /the React & Node.js Engineer position/);
    assert.doesNotMatch(result.body, /null|undefined| at /);
  });

  it('never guesses recruiter addresses or extracts one from an ambiguous stored contact', () => {
    assert.equal(recruiterEmail(null), '');
    assert.equal(recruiterEmail('Alex at Example Labs'), '');
    assert.equal(recruiterEmail('Alex <hiring@example.com>'), '');
    assert.equal(recruiterEmail(' hiring@example.com '), 'hiring@example.com');
  });

  it('keeps outside titles on one line and omits non-web posting links', () => {
    const result = templateMessage({ ...job, title: 'Engineer\r\nBcc: attacker@example.com', url: 'javascript:alert(1)' }, fields);
    assert.doesNotMatch(result.subject, /[\r\n]/);
    assert.doesNotMatch(result.body, /javascript:/);
  });
});

describe('reviewed Gmail handoff', () => {
  it('encodes the exact preview as separate URL parameters, including Unicode and reserved characters', () => {
    const input = { ...fields, subject: 'Application: R&D + React?', body: 'Hello,\nहिन्दी & café + 100%\n?to=someone-else@example.com#fragment' };
    const result = reviewEmail(input);
    assert.equal(result.ok, true);
    if (!result.ok) return;
    const url = new URL(result.gmailUrl);
    assert.equal(url.origin, 'https://mail.google.com');
    assert.equal(url.searchParams.get('to'), input.recipient);
    assert.equal(url.searchParams.get('su'), input.subject);
    assert.equal(url.searchParams.get('body'), input.body);
    assert.equal(url.searchParams.has('bcc'), false);
    assert.equal(url.hash, '');
    assert.deepEqual(result.fields, input);
  });

  it('refuses invalid or multiple recipients, control characters, blank fields and missing names', () => {
    for (const change of [
      { recipient: 'invalid' }, { recipient: 'one@example.com,two@example.com' },
      { recipient: 'a@example.com\r\nBcc: b@example.com' }, { subject: 'Hello\nBcc: b@example.com' },
      { name: '' }, { name: 'Karan\nAnother person' }, { subject: '  ' }, { body: ' ' },
      { body: 'hello\u0000world' }, { subject: 's'.repeat(201) }, { body: 's'.repeat(6001) },
    ]) assert.equal(reviewEmail({ ...fields, ...change }).ok, false, JSON.stringify(change));
  });

  it('normalizes browser form line endings for the preview and Gmail alike', () => {
    const result = reviewEmail({ ...fields, body: 'Hello,\r\n\r\nKaran' });
    assert.equal(result.ok, true);
    if (!result.ok) return;
    assert.equal(result.fields.body, 'Hello,\n\nKaran');
    assert.equal(new URL(result.gmailUrl).searchParams.get('body'), result.fields.body);
  });

  it('requires the name placeholder to be filled before handoff', () => {
    assert.deepEqual(reviewEmail({ ...fields, body: 'Thank you,\n[Your name]' }), { ok: false, error: 'unfinished' });
  });

  it('bounds encoded links, not just the original character count', () => {
    assert.deepEqual(reviewEmail({ ...fields, body: 'ह'.repeat(2000) }), { ok: false, error: 'tooLong' });
  });

  it('does not let a posted form choose an unknown template', () => {
    assert.equal(EmailFieldsSchema.safeParse({ ...fields, template: 'invent-experience' }).success, false);
  });
});
