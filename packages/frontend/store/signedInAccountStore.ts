import { create } from 'zustand';

/**
 * The provider's signed-in account, for the code that reads it outside React
 * (`observeInferredScope`). `useFollowSignedInAccount` is the only writer; a
 * component reads `useOxy` instead.
 */
export const useSignedInAccountStore = create<{
  isAuthenticated: boolean;
  userId: string | undefined;
}>(() => ({ isAuthenticated: false, userId: undefined }));
