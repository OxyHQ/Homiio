/**
 * The web follows Oxy's language from inside the app, without holding it back.
 *
 * `OxyProvider`'s `language` prop renders nothing until auth and the account's
 * language have resolved. On web that takes the page the Worker served off the
 * screen and leaves it blank for as long, so the web draws at once, in English,
 * and switches when Oxy's answer arrives. Native keeps the prop: its OS splash
 * covers the wait.
 */
import { useEffect, useRef } from 'react';
import { coerceToSupportedLocale } from '@oxy.so/core';
import { useOxy } from '@oxy.so/services/ui/client';

import {
  isSupportedLanguage,
  setStoredLanguage,
  SUPPORTED_LANGUAGE_CODES,
} from '@/utils/languagePreference';
import { logger } from '@/utils/logger';

export function useFollowOxyLanguage(): void {
  const { currentLanguage, isLanguageReady, isAuthResolved } = useOxy();
  // One change at a time, so a slow earlier catalog never lands after a later one.
  const changes = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    // Before auth resolves, the language is the device's, not the person's.
    if (!isLanguageReady || !isAuthResolved) return;
    const locale = coerceToSupportedLocale(currentLanguage, SUPPORTED_LANGUAGE_CODES, 'en-US');
    if (!isSupportedLanguage(locale)) return;
    changes.current = changes.current
      .then(() => setStoredLanguage(locale))
      .catch((error: unknown) => {
        // What is on screen stays: a language that failed to load changes nothing.
        logger.warn('Failed to follow the Oxy-resolved language', locale, error);
      });
  }, [currentLanguage, isLanguageReady, isAuthResolved]);
}
