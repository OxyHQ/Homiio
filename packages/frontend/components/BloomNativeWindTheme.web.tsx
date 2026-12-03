import type React from 'react';

/**
 * Web needs no publishing (Bloom writes its tokens as CSS variables), and the
 * preset's CommonJS file would pull a second copy of Bloom's theme into the
 * entry chunk. So it is not imported here.
 */
export function BloomNativeWindTheme({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
