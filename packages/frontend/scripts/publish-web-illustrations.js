const fs = require('node:fs');
const path = require('node:path');
const { gzipSync } = require('node:zlib');

const FRONTEND_ROOT = path.dirname(require.resolve('../package.json'));
const SOURCE_DIR = path.join(FRONTEND_ROOT, 'assets', 'illustrations');
const TARGET_DIR = path.join(FRONTEND_ROOT, 'public', 'illustrations');

function publishWebIllustrations() {
  fs.rmSync(TARGET_DIR, { recursive: true, force: true });
  fs.mkdirSync(TARGET_DIR, { recursive: true });
  for (const file of fs.readdirSync(SOURCE_DIR)) {
    if (!file.endsWith('.svg.json')) continue;
    const svg = JSON.parse(fs.readFileSync(path.join(SOURCE_DIR, file), 'utf8'));
    fs.writeFileSync(path.join(TARGET_DIR, `${file.slice(0, -5)}.gz`), gzipSync(svg, { level: 9 }));
  }
}

module.exports = { publishWebIllustrations };
