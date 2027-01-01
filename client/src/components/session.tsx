import { useQueryClient } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { ACCOUNT_QUERY_PREFIX } from "@/lib/admin";
import type { Auth, SignedInUser } from "@/lib/auth";

export type Session =
  /** Sign-in is not set up. Show nothing about it. */
  | { status: "unavailable" }
  | { status: "loading" }
  | { status: "signedOut"; auth: Auth }
  | { status: "signedIn"; auth: Auth; user: SignedInUser };

const SessionContext = createContext<Session>({ status: "unavailable" });

export function useSession() {
  return useContext(SessionContext);
}

export function SessionProvider({ auth, children }: { auth: Auth | null; children: ReactNode }) {
  const queryClient = useQueryClient();
  // Undefined until the first answer from sign-in.
  const [user, setUser] = useState<SignedInUser | null | undefined>(undefined);
  const userId = useRef<string | undefined>(undefined);

  useEffect(() => {
    return auth?.subscribe((nextUser) => {
      // The next user of this browser must not see the data of the last one.
      if (userId.current !== nextUser?.id) {
        queryClient.removeQueries({ queryKey: ["favorites"] });
        queryClient.removeQueries({ queryKey: [ACCOUNT_QUERY_PREFIX] });
      }
      userId.current = nextUser?.id;
      setUser(nextUser);
    });
  }, [auth, queryClient]);

  let session: Session;
  if (!auth) session = { status: "unavailable" };
  else if (user === undefined) session = { status: "loading" };
  else if (user === null) session = { status: "signedOut", auth };
  else session = { status: "signedIn", auth, user };

  return <SessionContext value={session}>{children}</SessionContext>;
}
