/**
 * The Bloom web app deploys to its own Workers and hostnames, never to the Expo app's, and no hostname belongs to two of them.
 *
 * `wrangler deploy` replaces whatever Worker has the configured name and claims whatever custom domain is configured, so a
 * Bloom config that named `homiio-frontend` (the Expo web app on homiio.com, `packages/frontend/wrangler.toml`, deployed from
 * `main` by `deploy-frontends.yml`) would overwrite production with the beta, with no error from Cloudflare.
 *
 * The beta and production are two Workers, and each workflow deploys only its own: a push to `bloom` (`deploy-web-beta.yml`)
 * reaches `beta.homiio.com` and never `homiio.com`, and production (`deploy-web.yml`) releases only from `main` and only behind
 * the switch `vars.BLOOM_WEB_DEPLOY`. Static: it reads the files those workflows deploy from.
 *
 *   node .github/scripts/check-web-worker-targets.mjs [<repository root>]
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const EXPECTED = [
  // The beta of the Bloom web app (`packages/native`), deployed by every push to `bloom`. Its one host is the beta's.
  { file: 'deploy/web/wrangler.toml', name: 'homiio-web', routes: ['beta.homiio.com'] },
  // The same app on the apex, released from `main` by `deploy-web.yml` behind `vars.BLOOM_WEB_DEPLOY` (the cutover).
  {
    file: 'deploy/web/wrangler.production.toml',
    name: 'homiio-web-production',
    routes: ['homiio.com'],
  },
];

/** Which workflow may deploy which config, from which branch, behind which switch. */
export const WORKFLOWS = {
  '.github/workflows/deploy-web-beta.yml': {
    config: 'deploy/web/wrangler.toml',
    branch: 'bloom',
    gate: "vars.BLOOM_BETA_DEPLOY == 'true'",
  },
  '.github/workflows/deploy-web.yml': {
    config: 'deploy/web/wrangler.production.toml',
    branch: 'main',
    gate: "vars.BLOOM_WEB_DEPLOY == 'true'",
  },
};

/** The Expo web app's Worker, deployed from `main` by `deploy-frontends.yml`: never a Bloom config's. */
const FORBIDDEN = /homiio-frontend/;

/** The TOML lines that carry meaning: comments and blank lines dropped. */
function significantLines(text) {
  return text
    .split('\n')
    .map((line) => line.replace(/#.*$/, '').trim())
    .filter((line) => line !== '');
}

/** Every way the configs and workflows under `root` would deploy somewhere else; empty when none. */
export function check(root) {
  const failures = [];
  const claimed = new Map();
  for (const { file, name, routes } of EXPECTED) {
    const path = join(root, file);
    if (!existsSync(path)) {
      failures.push(`${file} is missing.`);
      continue;
    }
    const lines = significantLines(readFileSync(path, 'utf8'));
    const names = lines
      .map((line) => /^name\s*=\s*"([^"]*)"$/.exec(line)?.[1])
      .filter((v) => v !== undefined);
    if (names.length !== 1 || names[0] !== name) {
      failures.push(`${file}: the Worker name is ${JSON.stringify(names)}, expected ["${name}"].`);
    }
    const patterns = lines
      .map((line) => /^pattern\s*=\s*"([^"]*)"$/.exec(line)?.[1])
      .filter((v) => v !== undefined);
    if (JSON.stringify([...patterns].sort()) !== JSON.stringify([...routes].sort())) {
      failures.push(
        `${file}: the routes are ${JSON.stringify(patterns)}, expected ${JSON.stringify(routes)}.`,
      );
    }
    const customDomains = lines.filter((line) => /^custom_domain\s*=\s*true$/.test(line)).length;
    if (customDomains !== patterns.length) {
      failures.push(
        `${file}: ${customDomains} of ${patterns.length} routes are custom domains; every route must be.`,
      );
    }
    if (!lines.some((line) => /^workers_dev\s*=\s*false$/.test(line))) {
      failures.push(
        `${file}: \`workers_dev = false\` is missing; the Worker would answer on workers.dev too.`,
      );
    }
    for (const pattern of patterns) {
      const owner = claimed.get(pattern);
      if (owner !== undefined)
        failures.push(
          `${file}: \`${pattern}\` is also a route of ${owner}; a hostname belongs to one Worker.`,
        );
      claimed.set(pattern, file);
    }
    for (const line of lines) {
      if (FORBIDDEN.test(line))
        failures.push(`${file}: \`${line}\` names the Expo web app's Worker.`);
    }
  }

  const configs = EXPECTED.map((entry) => entry.file);
  const workflows = join(root, '.github/workflows');
  for (const workflow of readdirSync(workflows)) {
    const file = `.github/workflows/${workflow}`;
    const text = readFileSync(join(workflows, workflow), 'utf8');
    const named = configs.filter((config) => text.includes(config));
    const own = WORKFLOWS[file];
    if (!own) {
      for (const config of named)
        failures.push(`${file}: names ${config}, which only its own workflow deploys.`);
      continue;
    }
    const deploys = [...text.matchAll(/wrangler deploy[\s\S]*?--config\s+"?([^"\s]+)"?/g)].map(
      (m) => m[1],
    );
    if (deploys.length !== 1 || !deploys[0].endsWith(`/${own.config}`)) {
      failures.push(
        `${file}: deploys ${JSON.stringify(deploys)}, expected exactly one \`--config\` ending in ${own.config}.`,
      );
    }
    for (const config of named) {
      if (config !== own.config)
        failures.push(`${file}: names ${config}, another workflow's Worker.`);
    }
    const branches = [...text.matchAll(/^\s*branches:\s*\[([^\]]*)\]/gm)].flatMap((m) =>
      m[1].split(',').map((b) => b.trim()),
    );
    if (branches.some((branch) => branch !== own.branch)) {
      failures.push(`${file}: runs on ${JSON.stringify(branches)}, expected only ${own.branch}.`);
    }
    if (!text.includes(`refs/heads/${own.branch}`))
      failures.push(`${file}: does not hold its jobs to refs/heads/${own.branch}.`);
    if (!text.includes(own.gate))
      failures.push(
        `${file}: the switch \`${own.gate}\` is missing; merging it would deploy by itself.`,
      );
  }
  for (const file of Object.keys(WORKFLOWS)) {
    if (!existsSync(join(root, file))) failures.push(`${file} is missing.`);
  }
  return failures;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const failures = check(process.argv[2] ?? '.');
  if (failures.length > 0) {
    console.error('check-web-worker-targets: the Bloom web app would deploy somewhere else:\n');
    for (const failure of failures) console.error(`  - ${failure}`);
    process.exit(1);
  }
  console.log(
    `check-web-worker-targets: ${EXPECTED.map((e) => `${e.name} → ${e.routes.join(', ')}`).join('; ')}.`,
  );
}
