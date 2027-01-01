/**
 * The home page the Worker serves and the one the app draws over it say the same
 * thing. A heading, paragraph or link in one and not the other is content that
 * appears or vanishes when the app mounts.
 */
import type React from 'react';
import { Platform } from 'react-native';
import { BloomThemeProvider } from '@oxy.so/bloom/theme';
import { render } from '@testing-library/react-native';
import { createInstance } from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';

import { HomeAbout } from '@/components/home/HomeAbout';
import { HomeFooter } from '@/components/home/HomeFooter';
import en from '@/locales/en.json';

const { renderHome } = require('../../worker/document.js') as {
  renderHome: (shell: string) => string;
};

jest.mock('expo-router', () => {
  const { Text } = jest.requireActual('react-native');
  return {
    Link: ({ href, rel, children }: { href: string; rel?: string; children: React.ReactNode }) => (
      <Text testID={`link:${href}`} accessibilityHint={rel}>
        {children}
      </Text>
    ),
  };
});

const served = renderHome('<head><title></title></head><body><div id="root"></div></body>');

/** The served text nodes, with the entities `escapeHtml` writes turned back. */
function servedWords() {
  const written = /<main>[\s\S]*<\/footer>/.exec(served)?.[0] ?? '';
  return [...written.matchAll(/>([^<>]+)</g)]
    .map((match) => match[1].trim())
    .filter(Boolean)
    .map((text) => text.replace(/&quot;/g, '"').replace(/&amp;/g, '&'));
}

describe('the home content the app draws', () => {
  beforeEach(() => {
    jest.replaceProperty(Platform, 'OS', 'web');
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('holds every word and link the Worker served', () => {
    const i18n = createInstance();
    void i18n.use(initReactI18next).init({
      resources: { 'en-US': { translation: en } },
      lng: 'en-US',
      initAsync: false,
      interpolation: { escapeValue: false },
    });

    const view = render(
      <BloomThemeProvider>
        <I18nextProvider i18n={i18n}>
          <HomeAbout />
          <HomeFooter />
        </I18nextProvider>
      </BloomThemeProvider>,
    );

    const drawn: string[] = [];
    const collect = (node: unknown) => {
      if (typeof node === 'string') drawn.push(node);
      else if (Array.isArray(node)) node.forEach(collect);
      else if (node) collect((node as { children: unknown }).children);
    };
    collect(view.toJSON());
    const text = drawn.join('').replace(/\s+/g, '');

    for (const words of servedWords()) {
      // The heading is the hero's, not this block's.
      if (words === en.home.about.heading) continue;
      expect(text).toContain(words.replace(/\s+/g, ''));
    }

    const hrefs = [...served.matchAll(/<a href="([^"]+)"/g)].map((match) => match[1]);
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) expect(view.getByTestId(`link:${href}`)).toBeTruthy();

    // The ecosystem links are in the served HTML and the drawn footer alike, and followable.
    for (const href of ['https://mention.org/', 'https://oxy.so/']) {
      expect(hrefs).toContain(href);
      const drawnLink = view.getByTestId(`link:${href}`);
      expect(drawnLink.props.accessibilityHint).toBeUndefined();
    }
    expect(hrefs.filter((href) => href === 'https://oxy.so/')).toHaveLength(1);
    expect(view.getAllByTestId('link:https://oxy.so/')).toHaveLength(1);
    expect(view.getByText('Mention')).toBeTruthy();
  });
});
