import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DATA_DIR_ENV, LEGACY_DATA_DIR_ENV, dataDirFor, resolveDataDir } from './data-dir';

test('each system keeps the data in its own application-data place', () => {
  assert.equal(dataDirFor('darwin', {}, '/Users/jane'), '/Users/jane/Library/Application Support/Jobido');
  assert.equal(dataDirFor('linux', {}, '/home/jane'), '/home/jane/.local/share/jobido');
  assert.equal(
    dataDirFor('win32', { APPDATA: 'C:\\Users\\Jane\\AppData\\Roaming' }, 'C:\\Users\\Jane'),
    'C:\\Users\\Jane\\AppData\\Roaming\\Jobido',
  );
});

test('the system variables that say where data goes are honoured, with a fallback when unset', () => {
  assert.equal(dataDirFor('linux', { XDG_DATA_HOME: '/data/xdg' }, '/home/jane'), '/data/xdg/jobido');
  assert.equal(dataDirFor('win32', {}, 'C:\\Users\\Jane'), 'C:\\Users\\Jane\\AppData\\Roaming\\Jobido');
});

test('JOBIDO_DATA_DIR selects a custom folder on every system; a blank one does not', () => {
  for (const platform of ['darwin', 'linux', 'win32'] as const) {
    assert.equal(dataDirFor(platform, { [DATA_DIR_ENV]: '/mnt/big/jobido' }, '/home/jane'), '/mnt/big/jobido');
  }
  assert.equal(dataDirFor('linux', { [DATA_DIR_ENV]: '  ' }, '/home/jane'), '/home/jane/.local/share/jobido');
});

test('moves the previous default data folder into the Jobido location once', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jobido-data-'));
  try {
    const previous = path.join(home, 'Library', 'Application Support', 'ApplyPack');
    const expected = path.join(home, 'Library', 'Application Support', 'Jobido');
    fs.mkdirSync(previous, { recursive: true });
    fs.writeFileSync(path.join(previous, 'db.json'), 'state');

    assert.equal(resolveDataDir('darwin', {}, home), expected);
    assert.equal(fs.readFileSync(path.join(expected, 'db.json'), 'utf8'), 'state');
    assert.equal(fs.existsSync(previous), false);
    assert.equal(resolveDataDir('darwin', {}, home), expected);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('does not overwrite a Jobido data folder when both locations exist', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jobido-data-'));
  const previous = path.join(home, 'Library', 'Application Support', 'ApplyPack');
  const current = path.join(home, 'Library', 'Application Support', 'Jobido');
  try {
    fs.mkdirSync(previous, { recursive: true });
    fs.mkdirSync(current, { recursive: true });
    fs.writeFileSync(path.join(previous, 'old.txt'), 'previous');
    fs.writeFileSync(path.join(current, 'new.txt'), 'current');

    assert.throws(() => resolveDataDir('darwin', {}, home), /Both a previous data folder and the Jobido data folder exist/);
    assert.equal(fs.readFileSync(path.join(previous, 'old.txt'), 'utf8'), 'previous');
    assert.equal(fs.readFileSync(path.join(current, 'new.txt'), 'utf8'), 'current');
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('migrates a custom previous data folder to the configured Jobido location', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jobido-data-'));
  const previous = path.join(home, 'custom-previous-data');
  const current = path.join(home, 'custom-jobido-data');
  try {
    fs.mkdirSync(previous);
    fs.writeFileSync(path.join(previous, 'db.json'), 'state');

    assert.equal(
      resolveDataDir('darwin', { [LEGACY_DATA_DIR_ENV]: previous, [DATA_DIR_ENV]: current }, home),
      current,
    );
    assert.equal(fs.readFileSync(path.join(current, 'db.json'), 'utf8'), 'state');
    assert.equal(fs.existsSync(previous), false);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});

test('refuses to move data while its previous Postgres process is alive', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jobido-data-'));
  const previous = path.join(home, 'Library', 'Application Support', 'ApplyPack');
  try {
    fs.mkdirSync(path.join(previous, 'postgres'), { recursive: true });
    fs.writeFileSync(path.join(previous, 'postgres', 'postmaster.pid'), `${process.pid}\n`);

    assert.throws(() => resolveDataDir('darwin', {}, home), /Stop the running app and try again/);
    assert.equal(fs.existsSync(previous), true);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
});
