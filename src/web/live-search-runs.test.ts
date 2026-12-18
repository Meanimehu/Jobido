import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getLiveSearchRun, liveResultAt, startLiveSearch, type LiveSearchRun } from './live-search-runs';
import type { LiveQuery } from '../live-search/query';
import type { SourceResult } from '../live-search/providers';

const query: LiveQuery = { query: 'React', skills: '', country: 'IN', workplace: '', days: 30, sources: ['himalayas'] };
async function done(run: LiveSearchRun) {
  for (let i = 0; i < 30 && !run.done; i++) await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(run.done, true);
}
test('a second click joins the active search and indices cannot be saved while it is changing', async () => {
  let release!: (value: SourceResult) => void;
  let calls = 0;
  const wait = new Promise<SourceResult>((resolve) => { release = resolve; });
  const run = startLiveSearch(query, { app_id: 'private-fixture-id', app_key: 'private-fixture-key' }, async () => { calls++; return wait; });
  assert.equal(startLiveSearch(query).id, run.id);
  assert.equal(calls, 1);
  assert.equal(liveResultAt(run, 0), null);
  assert.equal(JSON.stringify(run).includes('private-fixture'), false);
  release({ source: 'himalayas', state: 'ok', jobs: [] });
  await done(run);
  assert.equal(getLiveSearchRun(run.id), run);
  assert.equal(getLiveSearchRun('missing'), null);
});
test('a failed source does not discard successful results and a completed index is stable', async () => {
  const run = startLiveSearch({ ...query, sources: ['remotive', 'himalayas'] }, undefined, async (source) => {
    if (source === 'remotive') throw new Error('fixture failure');
    return { source, state: 'ok', jobs: [{ companyId: 0, externalId: 'fixture', title: 'React Developer', url: 'https://example.com/jobs/react', employer: 'Fixture Co', location: 'Remote · India', description: 'Build React apps.', locationHints: { workplace: 'REMOTE', countries: ['IN'] }, postedAt: new Date() }] };
  });
  await done(run);
  assert.equal(run.sources[0]?.state, 'failed');
  assert.equal(run.results.length, 1);
  assert.equal(liveResultAt(run, 0)?.result.job.title, 'React Developer');
  assert.equal(liveResultAt(run, -1), null);
  assert.equal(liveResultAt(run, 100), null);
  assert.equal(liveResultAt(run, 0.5), null);
});
