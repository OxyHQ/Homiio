import { readFileSync } from 'node:fs';
import path from 'node:path';

/**
 * ONE PRODUCTION CLIENT ID, AND IT IS A CONSTANT.
 *
 * The id is public (it ships in every bundle), yet it used to be configured in a
 * repository variable, in `eas.json` and in `app.config.js`, and the web deploy
 * silently signed in as the wrong Oxy application whenever the variable stopped
 * being injected. A release build now takes it from `config.ts`, and this keeps
 * that constant equal to the id `app.config.js` signs the binary's update
 * manifest with.
 */

const read = (name: string): string => readFileSync(path.join(__dirname, '..', name), 'utf8');
const ID = /oxy_dk_[0-9a-f]{48}/;

describe('the Oxy client id', () => {
  const production = read('config.ts').match(
    /PRODUCTION_OXY_CLIENT_ID = '(oxy_dk_[0-9a-f]{48})'/,
  )?.[1];

  it('is the one the binary signs its update manifest with', () => {
    expect(production).toBeDefined();
    expect(read('app.config.js').match(ID)?.[0]).toBe(production);
  });

  it('is not injected through eas.json or the web deploy any more', () => {
    expect(read('eas.json')).not.toContain('EXPO_PUBLIC_OXY_CLIENT_ID');
    expect(
      readFileSync(
        path.join(__dirname, '..', '..', '..', '.github', 'workflows', 'deploy-frontends.yml'),
        'utf8',
      ),
    ).not.toContain('EXPO_PUBLIC_OXY_CLIENT_ID');
  });

  it('keeps a dev server off the production id', () => {
    const development = read('config.ts').match(
      /DEVELOPMENT_OXY_CLIENT_ID = '(oxy_dk_[0-9a-f]{48})'/,
    )?.[1];
    expect(development).toBeDefined();
    expect(development).not.toBe(production);
  });
});
