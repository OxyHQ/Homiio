/**
 * Global Jest setup (runs after the test framework is installed).
 *
 * React Native Reanimated 4 + Worklets need to be mocked under Jest: their
 * real modules call into a native Worklets runtime that doesn't exist in the
 * Node test environment. We use Reanimated's own official Jest mock and its
 * `setUpTests()` helper (which installs the animated-style matchers). Paired
 * with `resolver: 'react-native-reanimated/jest/resolver.js'` in jest.config.js
 * — which strips the `.native` extension so Worklets and Reanimated's
 * initialisers resolve their mockable builds — this lets any component that
 * transitively imports Reanimated (most of the app, via Bloom's
 * dialog/bottom-sheet) render in tests.
 *
 * Worklets itself is replaced by its own shipped mock: Gesture Handler 3 asks it
 * for the UI runtime holder at import time, which the non-native build answers
 * by throwing (asynchronously, so it crashes the Jest worker, not a test).
 */
jest.mock('react-native-worklets', () => require('react-native-worklets/lib/module/mock'));

jest.mock('react-native-reanimated', () => {
  const mock = require('react-native-reanimated/mock');
  return {
    ...mock,
    // Reanimated's own mock ships this one commented out ("ADD ME IF NEEDED").
    // Bloom's press animation calls it on every pressable, so without it any
    // component rendering a Bloom Button throws "not a function".
    useReducedMotion: () => false,
    // The mock makes `elastic` the identity, so it returns its bounciness
    // instead of a curve; Bloom's toast samples the curve at import.
    Easing: { ...mock.Easing, elastic: () => (t) => t },
  };
});

require('react-native-reanimated').setUpTests();

/**
 * @oxy.so/services wraps its native UI in KeyboardProvider. Jest has no linked
 * native keyboard module, so keep the provider boundary while rendering its
 * children directly in the Node test environment.
 */
jest.mock('react-native-keyboard-controller', () => ({
  KeyboardProvider: ({ children }) => children,
}));

/**
 * @react-native-async-storage/async-storage requires a native module that does
 * not exist in the Node/Jest environment. Use the official in-memory mock so
 * any module that transitively imports AsyncStorage (e.g. @oxy.so/core's
 * platformCrypto on the react-native code path) does not throw at load time.
 */
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

/**
 * Report fonts as already loaded so components that mount Bloom typography
 * (everything under BloomThemeProvider) don't trigger expo-font's async
 * `loadAsync().then(setLoaded)` after the synchronous test render — which would
 * otherwise log an "update was not wrapped in act(...)" warning. We keep every
 * other expo-font export intact and only stub the `useFonts` hook.
 */
jest.mock('expo-font', () => {
  const actual = jest.requireActual('expo-font');
  return {
    ...actual,
    useFonts: () => [true, null],
  };
});

/**
 * jest-expo@56.0.5 mocks ExpoCryptoAES (the native JSI module backing
 * expo-crypto's AES API) with only function stubs (decryptAsync/encryptAsync).
 * expo-crypto@56.0.4 introduced `AESEncryptionKey extends AesCryptoModule.EncryptionKey`
 * and `AESSealedData extends AesCryptoModule.SealedData`, which require those
 * fields to be extendible constructors — but the jest-expo mock omits them,
 * causing `TypeError: Super expression must either be null or a function` at
 * module load time.
 *
 * We intercept `requireNativeModule('ExpoCryptoAES')` by mocking the internal
 * expo-crypto module that calls it, forwarding the actual module's exports but
 * injecting stub constructors for EncryptionKey and SealedData so that the
 * class extension succeeds in the Jest environment.
 */
jest.mock('expo-crypto', () => {
  class EncryptionKey {}
  class SealedData {
    static fromParts() {
      return new SealedData();
    }
  }
  return {
    ...jest.requireActual('expo-crypto'),
    AESEncryptionKey: EncryptionKey,
    AESSealedData: SealedData,
  };
});
