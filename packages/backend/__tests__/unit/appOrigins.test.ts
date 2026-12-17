/**
 * The web origins the API answers with CORS: the app's own host, the Bloom
 * app's beta until the cutover, and nothing that only looks like them.
 */
import express from 'express';
import request from 'supertest';
import { createOxyCors } from '@oxy.so/core/server';
import { APP_ORIGINS, appOrigins } from '../../config/appOrigins';

function appWith(origins: string[]) {
  const app = express();
  app.use(createOxyCors({ appOrigins: origins }));
  app.get('/api/ping', (_req, res) => {
    res.json({ ok: true });
  });
  return app;
}

describe('appOrigins', () => {
  test('admits homiio.com and the Bloom beta', async () => {
    const app = appWith(appOrigins(''));
    for (const origin of ['https://homiio.com', 'https://beta.homiio.com']) {
      const response = await request(app).get('/api/ping').set('Origin', origin).expect(200);
      expect(response.headers['access-control-allow-origin']).toBe(origin);
    }
  });

  test('declines a lookalike of the beta', async () => {
    const app = appWith(appOrigins(''));
    const response = await request(app)
      .get('/api/ping')
      .set('Origin', 'https://beta.homiio.com.attacker.example');
    expect(response.headers['access-control-allow-origin']).toBeUndefined();
  });

  test("adds the deployment's own origins and drops blanks", () => {
    expect(appOrigins(' https://preview.example , ,')).toEqual([
      ...APP_ORIGINS,
      'https://preview.example',
    ]);
  });
});
