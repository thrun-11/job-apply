// test/artifacts.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { runDir, writeSnapshot } from '../scripts/artifacts.mjs';

test('creates a run directory and writes a snapshot', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ja-'));
  const dir = runDir('app1', { root });
  assert.ok(fs.existsSync(dir));
  const file = writeSnapshot('app1', 'page-1', { fields: [] }, { root });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).step, 'page-1');
});
