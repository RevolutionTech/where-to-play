import { act } from "@testing-library/react";
import type { Auth, SignedInUser } from "@/lib/auth";

export const alice = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "alice@example.com",
  name: "Alice Example",
};

/** Sign-in with no Supabase. "signInRequests" has the page to return to for each sign-in. */
export function fakeAuth(signedInUser: SignedInUser | null = null) {
  let user = signedInUser;
  const listeners = new Set<(user: SignedInUser | null) => void>();
  const signInRequests: string[] = [];
  const changeUser = (nextUser: SignedInUser | null) => {
    user = nextUser;
    act(() => {
      for (const listener of listeners) listener(user);
    });
  };
  const auth: Auth = {
    getAccessToken: async () => (user ? `token-of-${user.id}` : null),
    signInWithGoogle: async (redirectTo) => {
      signInRequests.push(redirectTo);
    },
    signOut: async () => changeUser(null),
    subscribe: (listener) => {
      listeners.add(listener);
      listener(user);
      return () => listeners.delete(listener);
    },
  };
  return { auth, signInRequests, changeUser };
}
