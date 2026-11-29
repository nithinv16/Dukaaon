import { useAuthStore } from './auth';
import { useLocationStore } from './location';

/**
 * Keeps the distance setting per account: when the signed-in user changes
 * (logout, another account on the same phone), the location store switches to
 * that account's own distance, or the default for a new account.
 * Imported once from app/_layout.tsx.
 */
let started = false;

export function startDistanceAccountSync(): void {
  if (started) return;
  started = true;

  const apply = () => {
    const userId = useAuthStore.getState().user?.id ?? null;
    useLocationStore.getState().setActiveUser(userId);
  };

  const begin = () => {
    apply();
    let lastId = useAuthStore.getState().user?.id ?? null;
    useAuthStore.subscribe((state) => {
      const id = state.user?.id ?? null;
      if (id !== lastId) {
        lastId = id;
        apply();
      }
    });
  };

  // Wait for the saved distances to load, or they would overwrite the switch.
  const persistApi = (useLocationStore as any).persist;
  if (persistApi?.hasHydrated?.()) begin();
  else if (persistApi?.onFinishHydration) persistApi.onFinishHydration(() => begin());
  else begin();
}
