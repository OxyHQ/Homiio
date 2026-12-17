/**
 * The worker-target guard fails on each way the Bloom web app could deploy somewhere else (and passes this repository).
 *
 *   node --test .github/scripts/test-check-web-worker-targets.mjs
 */
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { check } from './check-web-worker-targets.mjs';

const root = join(import.meta.dirname, '..', '..');
const copies = [];
after(() => {
  for (const dir of copies) rmSync(dir, { recursive: true, force: true });
});

/** A copy of the deploy configs and workflows with one file changed. */
function mutated(file, change) {
  const dir = mkdtempSync(join(tmpdir(), 'worker-targets-'));
  copies.push(dir);
  cpSync(join(root, 'deploy'), join(dir, 'deploy'), { recursive: true });
  cpSync(join(root, '.github/workflows'), join(dir, '.github/workflows'), { recursive: true });
  const path = join(dir, file);
  writeFileSync(path, change(readFileSync(path, 'utf8')));
  return dir;
}

describe('check-web-worker-targets', () => {
  it('passes this repository', () => {
    assert.deepEqual(check(root), []);
  });
  it("fails a beta that names the Expo app's Worker", () => {
    const dir = mutated('deploy/web/wrangler.toml', (t) =>
      t.replace('name = "homiio-web"', 'name = "homiio-frontend"'),
    );
    assert.ok(check(dir).some((f) => f.includes('homiio-frontend')));
  });
  it('fails a beta that claims the apex', () => {
    const dir = mutated('deploy/web/wrangler.toml', (t) =>
      t.replace('pattern = "beta.homiio.com"', 'pattern = "homiio.com"'),
    );
    assert.ok(check(dir).some((f) => f.includes('routes are')));
  });
  it('fails production without its switch', () => {
    const dir = mutated('.github/workflows/deploy-web.yml', (t) =>
      t.replaceAll("vars.BLOOM_WEB_DEPLOY == 'true'", 'true'),
    );
    assert.ok(check(dir).some((f) => f.includes('switch')));
  });
  it('fails the beta workflow deploying production', () => {
    const dir = mutated('.github/workflows/deploy-web-beta.yml', (t) =>
      t.replace('deploy/web/wrangler.toml', 'deploy/web/wrangler.production.toml'),
    );
    assert.ok(check(dir).length > 0);
  });
  it('fails another workflow that names a Bloom config', () => {
    const dir = mutated(
      '.github/workflows/deploy-frontends.yml',
      (t) => `${t}\n# deploy/web/wrangler.toml\n`,
    );
    assert.ok(check(dir).some((f) => f.includes('deploy-frontends.yml')));
  });
});
