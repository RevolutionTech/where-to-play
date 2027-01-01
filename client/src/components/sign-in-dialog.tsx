import { Link, useRouterState } from "@tanstack/react-router";
import { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Auth } from "@/lib/auth";
import { withoutSignInParams } from "@/lib/sign-in-url";

export function SignInDialog(props: {
  auth: Auth;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Says what sign-in is for. The default is favorites. */
  title?: string;
  description?: string;
}) {
  const {
    title = "Save your favorite places",
    description = "Sign in, then select the star next to a place. Your favorites show first on each game page.",
  } = props;
  const href = useRouterState({ select: (state) => state.location.href });
  const [failed, setFailed] = useState(false);

  const signIn = async () => {
    setFailed(false);
    try {
      // The user comes back to the page that they are on.
      await props.auth.signInWithGoogle(`${window.location.origin}${withoutSignInParams(href)}`);
    } catch (error) {
      console.error("Sign-in failed:", error);
      setFailed(true);
    }
  };

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <GoogleSignInButton onClick={signIn} />
        {failed ? (
          <p role="alert" className="text-center text-sm text-destructive">
            Sign-in did not work. Try again.
          </p>
        ) : null}
        <p className="text-center text-xs text-muted-foreground">
          <Link
            to="/privacy"
            className="underline underline-offset-4"
            onClick={() => props.onOpenChange(false)}
          >
            What we store
          </Link>
        </p>
      </DialogContent>
    </Dialog>
  );
}

// Colors, logo, and text follow https://developers.google.com/identity/branding-guidelines.
function GoogleSignInButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="mx-auto flex h-10 items-center gap-2.5 rounded-full border border-[#747775] bg-white px-3 text-sm font-medium text-[#1f1f1f] hover:bg-[#f2f2f2] focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
    >
      <svg viewBox="0 0 48 48" className="size-5" aria-hidden="true">
        <path
          fill="#EA4335"
          d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
        />
        <path
          fill="#4285F4"
          d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
        />
        <path
          fill="#FBBC05"
          d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
        />
        <path
          fill="#34A853"
          d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
        />
      </svg>
      Sign in with Google
    </button>
  );
}
