import { useEffect, useState } from 'react';
import { View } from 'react-native';
import type { HousingIllustrationName } from './HousingIllustration';
import { ThemedIllustration } from './ThemedIllustration';

export type { HousingIllustrationName } from './HousingIllustration';

export function HousingIllustration({
  name,
  size = 120,
}: {
  name: HousingIllustrationName;
  size?: number;
}) {
  const [art, setArt] = useState<{ name: HousingIllustrationName; svg: string }>();

  useEffect(() => {
    const controller = new AbortController();
    const file = name === 'saved' ? 'saved-homes' : name;
    void fetch(`/illustrations/${file}.svg.gz`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok || !response.body) return;
        // The Worker declares gzip on the wire. Expo's dev server serves the
        // same precompressed file as a plain asset, so unwrap it here there.
        const svg = response.headers.get('content-type')?.startsWith('image/svg+xml')
          ? await response.text()
          : await new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).text();
        if (!controller.signal.aborted && /^\s*<svg[\s>]/.test(svg)) setArt({ name, svg });
      })
      .catch(() => {
        // The title and action remain usable if an illustration cannot load.
      });
    return () => controller.abort();
  }, [name]);

  return art?.name === name ? (
    <ThemedIllustration svg={art.svg} size={size} />
  ) : (
    <View aria-hidden style={{ width: size, height: size }} />
  );
}
