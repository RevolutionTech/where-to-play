import { createClient } from "@supabase/supabase-js";

export type SignedInUser = { id: string; email: string; name: string | null };

/** What the app needs from sign-in. */
export type Auth = {
  /** The token for the signed-in user, or null when there is none. */
  getAccessToken(): Promise<string | null>;
  /** Leaves the page for Google. Google sends the user back to "redirectTo". */
  signInWithGoogle(redirectTo: string): Promise<void>;
  /** Signs out this browser only. */
  signOut(): Promise<void>;
  /**
   * Calls the listener with the current user, and again after each change. Returns a function
   * that stops the calls.
   */
  subscribe(listener: (user: SignedInUser | null) => void): () => void;
};

// The browser uses Supabase only to sign in and to get the access token. Every other request
// goes to this app's own server.
export function createSupabaseAuth(supabaseUrl: string, publishableKey: string): Auth {
  const supabase = createClient(supabaseUrl, publishableKey, { auth: { flowType: "pkce" } });
  return {
    async getAccessToken() {
      const { data } = await supabase.auth.getSession();
      return data.session?.access_token ?? null;
    },
    async signInWithGoogle(redirectTo) {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo },
      });
      if (error) throw error;
    },
    async signOut() {
      // The default scope also ends the user's sessions in bg-shortlist, which shares the project.
      await supabase.auth.signOut({ scope: "local" });
    },
    subscribe(listener) {
      const { data } = supabase.auth.onAuthStateChange((_event, session) => {
        const user = session?.user;
        listener(
          user
            ? { id: user.id, email: user.email ?? "", name: profileName(user.user_metadata) }
            : null,
        );
      });
      return () => data.subscription.unsubscribe();
    },
  };
}

// A stored session can lack the profile, and an error here would leave the user signed out.
function profileName(profile: Record<string, unknown> | undefined) {
  const { full_name: fullName, name } = profile ?? {};
  if (typeof fullName === "string" && fullName !== "") return fullName;
  return typeof name === "string" && name !== "" ? name : null;
}

/** Returns null when sign-in is not set up. The site then has no sign-in and no favorites. */
export function createAuthFromEnvironment(): Auth | null {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
  const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!supabaseUrl || !publishableKey) return null;
  return createSupabaseAuth(supabaseUrl, publishableKey);
}
