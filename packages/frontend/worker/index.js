import { handleWellKnown } from './appAssociation.js';

export default {
  async fetch(request, env) {
    // `/.well-known/` is answered here (App Links); everything else is the app.
    const association = handleWellKnown(request);
    if (association) return association;
    const response = await env.ASSETS.fetch(request);
    const { pathname } = new URL(request.url);
    if (
      /^\/illustrations\/[a-zA-Z-]+\.svg\.gz$/.test(pathname) &&
      (response.status === 200 || response.status === 304) &&
      !response.headers.get('content-type')?.startsWith('text/html')
    ) {
      const headers = new Headers(response.headers);
      headers.set('Content-Type', 'image/svg+xml; charset=utf-8');
      headers.set('Content-Encoding', 'gzip');
      return new Response(response.body, {
        status: response.status,
        headers,
        encodeBody: 'manual',
      });
    }
    return response;
  },
};
