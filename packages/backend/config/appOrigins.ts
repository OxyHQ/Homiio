/**
 * Browser origins beside the Oxy apex family `createOxyCors` always admits.
 * `CORS_ALLOWED_ORIGINS` (comma-separated) adds a deployment's extra web origin,
 * such as a preview; an entry that is not an origin is dropped and logged by
 * the SDK. A native app sends no `Origin` and is not a CORS request.
 */
export const APP_ORIGINS: readonly string[] = [
  'https://homiio.com',
  // The Bloom web app's beta (the `bloom` branch's `deploy-web-beta.yml`, Worker
  // `homiio-web`). TEMPORARY: it leaves this list at the cutover, when the Bloom
  // app takes homiio.com (docs/bloom-app.md on `bloom`).
  'https://beta.homiio.com',
  'https://allo.you',
  'http://localhost:4130',
  'http://localhost:8130',
  'http://localhost:19006',
  'http://127.0.0.1:4130',
  'http://127.0.0.1:8130',
  'http://127.0.0.1:19006',
];

/** {@link APP_ORIGINS} plus the deployment's own `CORS_ALLOWED_ORIGINS`. */
export function appOrigins(extra: string | undefined = process.env.CORS_ALLOWED_ORIGINS): string[] {
  return [
    ...APP_ORIGINS,
    ...(extra ?? '')
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  ];
}
