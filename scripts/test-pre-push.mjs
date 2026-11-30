#!/usr/bin/env bun
/**
 * Fixture tests for scripts/pre-push.mjs. Run: bun scripts/test-pre-push.mjs
 */

import assert from 'node:assert/strict';
import { buildChecks, pushedRefs } from './pre-push.mjs';

const SHA = 'a'.repeat(40);
const OTHER = 'b'.repeat(40);
const ZERO = '0'.repeat(40);

assert.deepEqual(pushedRefs(`refs/heads/x ${SHA} refs/heads/x ${OTHER}\n`), [
  { localSha: SHA, remoteSha: OTHER },
]);
assert.deepEqual(pushedRefs(`refs/heads/new ${SHA} refs/heads/new ${ZERO}\n`), [
  { localSha: SHA, remoteSha: ZERO },
]);
// `git push origin HEAD` hands the hook `HEAD`, not `refs/heads/<name>`.
assert.deepEqual(pushedRefs(`HEAD ${SHA} refs/heads/x ${OTHER}\n`), [
  { localSha: SHA, remoteSha: OTHER },
]);
// A delete, a tag and an empty push are never checked.
assert.deepEqual(pushedRefs(`(delete) ${ZERO} refs/heads/gone ${OTHER}\n`), []);
assert.deepEqual(pushedRefs(`refs/heads/x ${ZERO} refs/heads/x ${OTHER}\n`), []);
assert.deepEqual(pushedRefs(`refs/tags/v1 ${SHA} refs/tags/v1 ${ZERO}\n`), []);
assert.deepEqual(pushedRefs(''), []);

const names = (scripts, files) => buildChecks(scripts, (f) => files.includes(f)).map((c) => c.name);
assert.deepEqual(names({}, []), ['Biome (changed files)']);
assert.deepEqual(names({ 'verify:fast': 'x' }, []), ['Biome (changed files)', 'verify:fast']);
assert.deepEqual(names({}, ['scripts/check-secret-scan.mjs']), [
  'Biome (changed files)',
  'Secret scan',
]);

const biome = buildChecks({})[0];
assert.ok(biome.when(['a.ts']));
assert.ok(!biome.when(['README.md']));
const [, args] = biome.command(['a.ts', 'b.md', 'c.json', 'd.png']);
assert.deepEqual(args.slice(-2), ['a.ts', 'c.json']);

console.log('pre-push: all fixture tests passed');
