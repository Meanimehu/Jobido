import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HttpError } from '../http';
import { queryLiveProvider, readLiveSource } from './providers';
import type { LiveQuery } from './query';

const query = (over: Partial<LiveQuery> = {}): LiveQuery => ({ query: 'React', skills: '', country: 'IN', workplace: '', days: 30, sources: ['himalayas'], ...over });
const himalayas = { title: 'React Developer', companyName: 'Fixture Co', guid: 'https://himalayas.app/jobs/react', applicationLink: 'https://himalayas.app/jobs/react', description: 'Build React apps.', locationRestrictions: ['India'] };
const remotive = { id: 42, title: 'React Developer', company_name: 'Fixture Co', url: 'https://remotive.com/jobs/react', candidate_required_location: 'India', description: 'Build React apps.' };
const pause = async () => {};

test('Himalayas receives query and country, not an unrelated browse request', async () => {
  const asked: URL[] = [];
  const jobs = await queryLiveProvider('himalayas', query({ query: 'React & Node' }), { pause, json: async (url) => { asked.push(new URL(url)); return { jobs: [himalayas], totalCount: 1 }; } });
  assert.equal(jobs.length, 1);
  assert.equal(asked[0]?.pathname, '/jobs/api/search');
  assert.equal(asked[0]?.searchParams.get('q'), 'React & Node');
  assert.equal(asked[0]?.searchParams.get('country'), 'IN');
  assert.deepEqual(jobs[0]?.locationHints?.countries, ['IN']);
});
test('Himalayas search pagination is bounded at three pages', async () => {
  const pages: string[] = [];
  const jobs = await queryLiveProvider('himalayas', query(), { pause, json: async (url) => { pages.push(new URL(url).searchParams.get('page')!); return { jobs: Array.from({ length: 20 }, (_, i) => ({ ...himalayas, guid: `${pages.length}-${i}` })), totalCount: 999 }; } });
  assert.deepEqual(pages, ['1', '2', '3']);
  assert.equal(jobs.length, 60);
});
test('Remotive receives its documented search parameter and returns attribution and original link', async () => {
  let asked = '';
  const jobs = await queryLiveProvider('remotive', query(), { pause, json: async (url) => { asked = url; return { jobs: [remotive] }; } });
  assert.equal(new URL(asked).searchParams.get('search'), 'React');
  assert.equal(jobs[0]?.employer, 'Fixture Co');
  assert.equal(jobs[0]?.url, remotive.url);
});
test('Adzuna receives a supported country, search terms and age; no unkeyed request is made', async () => {
  let asked = '';
  const io = { pause, json: async (url: string) => { asked = url; return { results: [] }; } };
  await queryLiveProvider('adzuna', query(), io, { app_id: 'fixture-id', app_key: 'fixture-key' });
  const url = new URL(asked);
  assert.equal(url.pathname, '/v1/api/jobs/in/search/1');
  assert.equal(url.searchParams.get('what'), 'React');
  assert.equal(url.searchParams.get('max_days_old'), '30');
  await assert.rejects(queryLiveProvider('adzuna', query(), io));
});
test('malformed provider payloads fail rather than pretending there are no jobs', async () => {
  await assert.rejects(queryLiveProvider('himalayas', query(), { pause, json: async () => ({ error: 'down' }) }));
});
test('remote-only sources explicitly decline an onsite search', async () => {
  let called = false;
  const result = await readLiveSource('himalayas', query({ workplace: 'ONSITE' }), undefined, { pause, json: async () => { called = true; return {}; } });
  assert.equal(result.state, 'unsupported');
  assert.equal(called, false);
});
test('cached results keep the original request timestamp and avoid another provider call', async () => {
  let calls = 0;
  const q = query({ query: 'unique cached React' });
  const io = { pause, json: async () => { calls++; return { jobs: [himalayas], totalCount: 1 }; } };
  const first = await readLiveSource('himalayas', q, undefined, io);
  const second = await readLiveSource('himalayas', q, undefined, io);
  assert.equal(first.state, 'ok');
  assert.equal(second.state, 'cached');
  assert.equal(second.checkedAt, first.checkedAt);
  assert.equal(calls, 1);
});
test('provider errors expose only a status code, never credential-bearing errors or URLs', async () => {
  const result = await readLiveSource('adzuna', query({ query: 'credential failure fixture' }), { app_id: 'fixture-secret-id', app_key: 'fixture-secret-key' }, { pause, json: async () => { throw new HttpError('fixture-secret-key', 403, 'https://api.adzuna.com/?app_key=fixture-secret-key'); } });
  assert.equal(result.state, 'failed');
  assert.equal(result.status, 403);
  assert.equal(JSON.stringify(result).includes('fixture-secret'), false);
});
test('Remotive cache is shared across client-only country filters and respects its per-process request budget', async () => {
  let calls = 0;
  const io = { pause, json: async () => { calls++; return { jobs: [remotive] }; } };
  const first = await readLiveSource('remotive', query({ query: 'remotive-budget-0' }), undefined, io);
  const cached = await readLiveSource('remotive', query({ query: 'remotive-budget-0', country: 'US' }), undefined, io);
  assert.equal(first.state, 'ok');
  assert.equal(cached.state, 'cached');
  for (let i = 1; i < 4; i++) await readLiveSource('remotive', query({ query: `remotive-budget-${i}` }), undefined, io);
  assert.equal((await readLiveSource('remotive', query({ query: 'remotive-budget-4' }), undefined, io)).state, 'limited');
  assert.equal(calls, 4);
});
