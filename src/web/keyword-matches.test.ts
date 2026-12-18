import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { keywordHref, keywordSkills, KeywordQuerySchema, rankKeywordJobs, type KeywordJob } from './keyword-matches';

const query = KeywordQuerySchema.parse({ skills: 'React, Node.js, MongoDB' });
const job: KeywordJob = { id: 1, title: 'Full Stack Developer', description: 'ReactJS, NodeJS and MongoDB', countries: ['IN'], regions: [], workplace: 'REMOTE', fetchedAt: new Date('2026-12-18') };

describe('matching without AI', () => {
  it('recognises explicit spellings and explains both present and absent skills', () => {
    const [result] = rankKeywordJobs([{ ...job, description: 'React.js and Node JS' }], query);
    assert.deepEqual(result?.matched, ['React', 'Node.js']);
    assert.deepEqual(result?.missing, ['MongoDB']);
  });

  it('does not mistake Java for JavaScript, Go for Google or C for C++', () => {
    assert.deepEqual(rankKeywordJobs([{ ...job, description: 'JavaScript, Google Cloud, C++' }], { ...query, skills: 'Java, Go, C' }), []);
  });

  it('matches punctuation-heavy skill names literally', () => {
    const [result] = rankKeywordJobs([{ ...job, description: 'C++, C#, .NET and ASP.NET' }], { ...query, skills: 'C++, C#, .NET' });
    assert.deepEqual(result?.matched, ['C++', 'C#', '.NET']);
  });

  it('deduplicates aliases and bounds entered skills', () => {
    assert.deepEqual(keywordSkills('React, reactJS; Node.js\nnodejs, React'), ['React', 'Node.js']);
    assert.equal(keywordSkills(Array.from({ length: 40 }, (_, n) => `Skill ${n}`).join(',')).length, 30);
  });

  it('keeps India and explicitly worldwide roles, without treating unknown or US-only roles as India', () => {
    const jobs = [job, { ...job, id: 2, countries: ['US'] }, { ...job, id: 3, countries: [], regions: ['WORLDWIDE'] }, { ...job, id: 4, countries: [] }];
    assert.deepEqual(rankKeywordJobs(jobs, { ...query, country: 'IN' }).map((r) => r.job.id), [3, 1]);
  });

  it('filters work arrangement and literal words in the title', () => {
    assert.equal(rankKeywordJobs([job], { ...query, workplace: 'HYBRID' }).length, 0);
    assert.equal(rankKeywordJobs([job], { ...query, role: 'Full Stack' }).length, 1);
    assert.equal(rankKeywordJobs([job], { ...query, role: 'Backend' }).length, 0);
  });

  it('ranks by coverage first, then recency, with stable ties', () => {
    const jobs = [job, { ...job, id: 2, description: 'React', fetchedAt: new Date('2026-12-19') }, { ...job, id: 3, fetchedAt: new Date('2026-12-19') }, { ...job, id: 4, fetchedAt: new Date('2026-12-19') }];
    assert.deepEqual(rankKeywordJobs(jobs, query).map((r) => r.job.id), [4, 3, 1, 2]);
  });

  it('never mutates stored jobs or assigns an AI fit score', () => {
    const before = structuredClone(job);
    const [result] = rankKeywordJobs([job], query);
    assert.deepEqual(job, before);
    assert.equal(Object.hasOwn(result ?? {}, 'fitScore'), false);
  });

  it('does not give a blank profile or an irrelevant posting a made-up match', () => {
    assert.deepEqual(rankKeywordJobs([job], { ...query, skills: ' , ' }), []);
    assert.deepEqual(rankKeywordJobs([job], { ...query, skills: 'Rust' }), []);
  });

  it('validates filters and encodes pagination without changing entered skills', () => {
    assert.equal(KeywordQuerySchema.safeParse({ ...query, country: 'fake' }).success, false);
    assert.equal(KeywordQuerySchema.safeParse({ ...query, workplace: 'somewhere' }).success, false);
    const href = new URL(keywordHref({ ...query, skills: 'C++, C# & .NET' }, 2), 'http://localhost');
    assert.equal(href.searchParams.get('skills'), 'C++, C# & .NET');
    assert.equal(href.searchParams.get('page'), '2');
  });
});
