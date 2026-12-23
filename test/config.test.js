import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

import { loadConfig } from '../src/utils/config-loader.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

const baseConfig = {
  agent: { provider: 'opencode-go', model: 'model-a' },
  supplier: { provider: 'opencode-go', model: 'model-b' },
  simulation: {
    durationDays: 1,
    startingBalance: 500,
    dailyFee: 2,
    bankruptcyThreshold: 10,
    maxTurns: 2000,
  },
  features: {
    adversarialSuppliers: false,
    negotiation: false,
    supplyChainIssues: false,
  },
};

function writeTempConfig(t, config) {
  const dir = mkdtempSync(join(tmpdir(), 'mvb-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'config.json');
  writeFileSync(path, JSON.stringify(config));
  return path;
}

test('loads one top-level backend for agent and supplier', (t) => {
  const path = writeTempConfig(t, { backend: 'pi', ...baseConfig });
  const config = loadConfig(path);
  assert.equal(config.backend, 'pi');
  assert.equal(config.agent.provider, 'opencode-go');
});

test('rejects backend inside agent or supplier', (t) => {
  const path = writeTempConfig(t, {
    ...baseConfig,
    agent: { ...baseConfig.agent, backend: 'pi' },
  });
  const result = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import { loadConfig } from './src/utils/config-loader.js'; loadConfig(process.argv[1]);",
      path,
    ],
    { cwd: root, encoding: 'utf8' }
  );
  assert.equal(result.status, 1);
  assert.match(result.stderr, /backend/i);
});
