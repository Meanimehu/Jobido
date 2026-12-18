import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LiveQuerySchema, liveResults, type LiveQuery } from './query';
import type { NormalizedJob } from '../types';

const now = new Date('2026-12-18T12:00:00Z');
const query = (over: Partial<LiveQuery> = {}): LiveQuery => ({ query: 'React', skills: '', country: 'IN', workplace: '', days: 30, sources: ['himalayas'], ...over });
const job = (over: Partial<NormalizedJob> = {}): NormalizedJob => ({ companyId: 0, externalId: 'one', title: 'React Developer', url: 'https://jobs.example.com/one', location: 'Remote · India', description: 'Build React interfaces with TypeScript and Node.js.', postedAt: new Date('2026-12-17T12:00:00Z'), locationHints: { workplace: 'REMOTE', countries: ['IN'] }, ...over });
const results = (jobs: NormalizedJob[], over: Partial<LiveQuery> = {}) => liveResults(jobs.map((j) => ({ source: 'himalayas' as const, job: j })), query(over), now);

test('query validation rejects invalid countries, empty sources, huge terms and forged sources', () => {
  assert.equal(LiveQuerySchema.safeParse(query()).success, true);
  for (const over of [{ query: 'x' }, { query: 'x'.repeat(101) }, { country: 'not-country' }, { sources: [] }, { sources: ['evil'] }, { days: 999 }]) {
    assert.equal(LiveQuerySchema.safeParse({ ...query(), ...over }).success, false);
  }
});
test('search source selections are deduplicated', () => {
  assert.deepEqual(LiveQuerySchema.parse(query({ sources: ['himalayas', 'himalayas'] })).sources, ['himalayas']);
});
test('India search excludes US-only and unknown locations, and admits worldwide', () => {
  assert.equal(results([job()]).length, 1);
  assert.equal(results([job({ location: 'Remote · USA', locationHints: { workplace: 'REMOTE', countries: ['US'] } })]).length, 0);
  assert.equal(results([job({ location: 'Remote', locationHints: { workplace: 'REMOTE' } })]).length, 0);
  assert.equal(results([job({ location: 'Remote · Worldwide', locationHints: { workplace: 'REMOTE' } })]).length, 1);
});
test('explicit work arrangement is applied without treating unknown as onsite', () => {
  assert.equal(results([job()], { workplace: 'ONSITE' }).length, 0);
  assert.equal(results([job()], { workplace: 'REMOTE' }).length, 1);
});
test('old and implausibly future listings are excluded; unknown dates remain labelled and sort last', () => {
  assert.equal(results([job({ postedAt: new Date('2020-01-01') })]).length, 0);
  assert.equal(results([job({ postedAt: new Date('2099-01-01') })]).length, 0);
  const list = results([job({ url: 'https://jobs.example.com/unknown', postedAt: now, undated: true }), job()]);
  assert.equal(list[0]?.job.url, 'https://jobs.example.com/one');
  assert.equal(list[1]?.job.undated, true);
});
test('original URLs are kept while repeated links are deduplicated across sources', () => {
  const list = liveResults([{ source: 'himalayas', job: job() }, { source: 'remotive', job: job({ url: 'https://jobs.example.com/one#apply' }) }], query(), now);
  assert.equal(list.length, 1);
  assert.equal(list[0]?.source, 'himalayas');
});
test('unsafe links never become result cards or save candidates', () => {
  for (const url of ['javascript:alert(1)', 'http://127.0.0.1/jobs', 'https://user:password@example.com/job']) assert.equal(results([job({ url })]).length, 0);
});
test('application URLs are rejected rather than truncated or repaired', () => {
  for (const url of ['https://jobs.example.com/' + 'x'.repeat(2_000), 'https://jobs.example.com/one\u0000two']) {
    assert.equal(results([job({ url })]).length, 0);
  }
});
test('optional skills rank actual keyword coverage without AI or invented scores', () => {
  const list = results([job({ url: 'https://jobs.example.com/less', description: 'React applications.' }), job()], { skills: 'React, Node.js, TypeScript' });
  assert.deepEqual(list[0]?.matched, ['React', 'Node.js', 'TypeScript']);
  assert.deepEqual(list[1]?.missing, ['Node.js', 'TypeScript']);
  assert.equal(results([job({ description: 'Java only', title: 'Backend developer' })], { skills: 'JavaScript' }).length, 0);
});
test('results are capped and returned jobs remain unchanged', () => {
  const input = Array.from({ length: 150 }, (_, i) => job({ url: `https://jobs.example.com/${i}` }));
  assert.equal(results(input).length, 100);
  assert.equal(input[0]?.companyId, 0);
});
test('preview data is bounded and database-unsafe control characters are removed', () => {
  const list = results([job({ title: 'React\u0000 Developer', description: 'React\u0000 ' + 'x'.repeat(70_000) })]);
  assert.equal(list.length, 1);
  assert.equal(list[0]?.job.title.includes('\u0000'), false);
  assert.equal(list[0]?.job.description.length, 60_000);
});
