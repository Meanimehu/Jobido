import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchStructuredPage, parseStructuredJobs } from './structured-page';

const now = new Date('2026-12-18T10:00:00Z');
const page = 'https://careers.example.com/jobs';
const posting = (over: Record<string, unknown> = {}) => ({
  '@context': 'https://schema.org', '@type': 'JobPosting',
  title: 'React Developer', url: '/jobs/react',
  description: '<p>Build React applications with TypeScript and accessible interfaces. Work with the API team to deliver tested features for customers.</p>',
  hiringOrganization: { name: 'Example Software' },
  jobLocation: { address: { addressLocality: 'Bengaluru', addressCountry: 'IN' } },
  datePosted: '2026-12-17', validThrough: '2027-01-31', ...over,
});
const html = (data: unknown) => `<html><script type="application/ld+json">${JSON.stringify(data)}</script></html>`;
const parse = (data: unknown) => parseStructuredJobs(html(data), page, 42, now);

test('public JSON-LD becomes a named job with its own URL, country and date', () => {
  const job = parse(posting())[0]!;
  assert.equal(job.companyId, 42);
  assert.equal(job.title, 'React Developer');
  assert.equal(job.employer, 'Example Software');
  assert.equal(job.url, 'https://careers.example.com/jobs/react');
  assert.match(job.location, /Bengaluru, IN/);
  assert.deepEqual(job.locationHints?.countries, ['IN']);
  assert.equal(job.description.includes('<p>'), false);
  assert.equal(job.postedAt.toISOString(), '2026-12-17T00:00:00.000Z');
  assert.equal(job.undated, false);
});

test('lists and graphs keep separate employers and job links', () => {
  const jobs = parse({ '@graph': [{ '@type': 'Organization', name: 'The board' }, posting(), posting({ url: '/jobs/node', title: 'Node Developer', hiringOrganization: { name: 'Second Employer' } })] });
  assert.equal(jobs.length, 2);
  assert.equal(jobs[1]?.employer, 'Second Employer');
  assert.notEqual(jobs[0]?.externalId, jobs[1]?.externalId);
  assert.equal(parse({ '@type': 'ItemList', itemListElement: [{ '@type': 'ListItem', item: posting() }] }).length, 1);
});

test('repeat fetches and duplicate markup keep stable identities', () => {
  const first = parse(posting())[0]!;
  const second = parse(posting({ title: 'Updated title' }))[0]!;
  assert.equal(first.externalId, second.externalId);
  assert.equal(parse([posting(), posting({ url: '/jobs/react#apply' })]).length, 1);
});

test('an individual posting may use the page address, a multi-job list may not', () => {
  assert.equal(parse(posting({ url: undefined }))[0]?.url, page);
  assert.equal(parse([posting({ url: undefined }), posting({ title: 'Other role', url: undefined })]).length, 0);
});

test('expired jobs, malformed records and teasers are excluded', () => {
  assert.equal(parse([posting({ validThrough: '2026-01-01' }), posting({ title: '' }), posting({ description: 'Apply now' }), posting({ title: '<b></b>' })]).length, 0);
  assert.equal(parse({ '@type': 'BlogPosting', title: 'We are hiring', description: 'news' }).length, 0);
  assert.equal(parseStructuredJobs('<script type="application/ld+json">{broken}</script>', page, 42, now).length, 0);
});

test('unsafe and restricted application links never enter the result', () => {
  for (const url of ['javascript:alert(1)', 'http://127.0.0.1/jobs', 'http://169.254.169.254/', 'https://user:secret@example.com/job', 'https://linkedin.com/jobs/view/123']) {
    assert.equal(parse(posting({ url })).length, 0, url);
  }
});

test('remote eligibility remains scoped to the stated country', () => {
  const job = parse(posting({ jobLocation: undefined, jobLocationType: 'TELECOMMUTE', applicantLocationRequirements: { '@type': 'Country', name: 'India' } }))[0]!;
  assert.equal(job.locationHints?.workplace, 'REMOTE');
  assert.deepEqual(job.locationHints?.countries, ['IN']);
  assert.equal(job.location, 'Remote · India');
});

test('missing employer stays unknown and missing or future dates stay undated', () => {
  for (const datePosted of [undefined, 'not-a-date', '2099-01-01']) {
    const job = parse(posting({ datePosted, hiringOrganization: undefined }))[0]!;
    assert.equal(job.undated, true);
    assert.equal(job.employer, null);
    assert.equal(job.postedAt, now);
  }
});

test('the reader bounds job counts and page size', () => {
  assert.equal(parse(Array.from({ length: 100 }, (_, i) => posting({ url: `/jobs/${i}` }))).length, 20);
  assert.equal(parseStructuredJobs('x'.repeat(2_000_001), page, 42, now).length, 0);
});

function fake(body = html(posting()), robots = 'User-agent: *\nAllow: /\nCrawl-delay: 3') {
  const asked: string[] = [];
  const pauses: number[] = [];
  return {
    asked, pauses,
    options: {
      aiTokens: [], now,
      async get(url: string) {
        asked.push(url);
        return new Response(url.endsWith('/robots.txt') ? robots : body);
      },
      async pause(ms: number) { pauses.push(ms); },
    },
  };
}

test('a fetch checks robots first, honors pacing, and returns the page jobs', async () => {
  const io = fake();
  const jobs = await fetchStructuredPage({ id: 42, atsToken: page }, io.options);
  assert.equal(jobs.length, 1);
  assert.deepEqual(io.asked, ['https://careers.example.com/robots.txt', page]);
  assert.deepEqual(io.pauses, [3_000]);
});

test('a newly disallowed page is not fetched', async () => {
  const io = fake('', 'User-agent: *\nDisallow: /jobs');
  await assert.rejects(fetchStructuredPage({ id: 42, atsToken: page }, io.options), /robots/i);
  assert.deepEqual(io.asked, ['https://careers.example.com/robots.txt']);
});

test('private source URLs are refused before any request', async () => {
  const io = fake();
  await assert.rejects(fetchStructuredPage({ id: 42, atsToken: 'http://10.0.0.1/jobs' }, io.options));
  assert.deepEqual(io.asked, []);
});

test('bot checks and oversized responses fail instead of looking like zero jobs', async () => {
  for (const body of ['<h1>Verify you are human</h1>', 'x'.repeat(2_000_001)]) {
    const io = fake(body);
    await assert.rejects(fetchStructuredPage({ id: 42, atsToken: page }, io.options));
  }
});

test('HTTP errors and a failing robots response are surfaced', async () => {
  for (const failRobots of [true, false]) {
    const io = fake();
    io.options.get = async (url: string) => new Response('', { status: failRobots || !url.endsWith('/robots.txt') ? 503 : 200 });
    await assert.rejects(fetchStructuredPage({ id: 42, atsToken: page }, io.options));
  }
});

test('a redirect to a different public website is not accepted as this source', async () => {
  const io = fake();
  io.options.get = async (url: string) => {
    const response = new Response(url.endsWith('/robots.txt') ? '' : html(posting()));
    if (!url.endsWith('/robots.txt')) Object.defineProperty(response, 'url', { value: 'https://other.example.com/jobs' });
    return response;
  };
  await assert.rejects(fetchStructuredPage({ id: 42, atsToken: page }, io.options), /redirected/);
});
