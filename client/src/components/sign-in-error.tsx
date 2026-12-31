import { useRouter, useRouterState } from "@tanstack/react-router";
import { X } from "lucide-react";
import { useSession } from "@/components/session";
import { Button } from "@/components/ui/button";
import { signInErrorCode, withoutSignInParams } from "@/lib/sign-in-url";

/** Shows why the user is not signed in after Google sent them back. */
export function SignInError() {
  const session = useSession();
  const router = useRouter();
  const location = useRouterState({ select: (state) => state.location });
  const errorCode = signInErrorCode(location.searchStr, location.hash);
  if (session.status === "unavailable" || errorCode === null) return null;

  return (
    <div
      role="alert"
      className="mx-auto mt-3 flex w-full max-w-3xl items-center gap-2 px-4 text-sm"
    >
      <p className="flex-1 rounded-lg bg-destructive/10 px-3 py-2 text-destructive">
        {errorCode === "signup_disabled"
          ? "Sign-in did not work, because new accounts are not open at this time."
          : "Sign-in did not work. Try again."}
      </p>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Close message"
        onClick={() => router.history.replace(withoutSignInParams(location.href))}
      >
        <X />
      </Button>
    </div>
  );
}
