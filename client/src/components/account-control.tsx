import { Link } from "@tanstack/react-router";
import { UserRound } from "lucide-react";
import { useRef, useState } from "react";
import { useSession } from "@/components/session";
import { SignInDialog } from "@/components/sign-in-dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { Auth, SignedInUser } from "@/lib/auth";
import { useDeleteFavorites } from "@/lib/favorites";

export function AccountControl() {
  const session = useSession();
  if (session.status === "signedOut") return <SignInControl auth={session.auth} />;
  if (session.status === "signedIn") {
    return <AccountMenu auth={session.auth} user={session.user} />;
  }
  return null;
}

function SignInControl({ auth }: { auth: Auth }) {
  const [dialogOpen, setDialogOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="lg" onClick={() => setDialogOpen(true)}>
        Sign in
      </Button>
      <SignInDialog auth={auth} open={dialogOpen} onOpenChange={setDialogOpen} />
    </>
  );
}

function AccountMenu({ auth, user }: { auth: Auth; user: SignedInUser }) {
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const deleteFavorites = useDeleteFavorites();
  const trigger = useRef<HTMLButtonElement>(null);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={trigger} variant="outline" size="lg">
            <UserRound aria-hidden />
            Account
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel className="break-all">{user.email}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link to="/privacy">Privacy</Link>
          </DropdownMenuItem>
          <DropdownMenuItem
            onSelect={() => {
              deleteFavorites.reset();
              setConfirmingDelete(true);
            }}
          >
            Delete my favorites
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => auth.signOut()}>Sign out</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <AlertDialog open={confirmingDelete} onOpenChange={setConfirmingDelete}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            // The menu item that opened the dialog is gone.
            event.preventDefault();
            trigger.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Delete all your favorites?</AlertDialogTitle>
            <AlertDialogDescription>
              This removes every star that you added. You cannot undo it. Your account stays.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {deleteFavorites.isError ? (
            <p role="alert" className="text-sm text-destructive">
              We could not delete your favorites. Try again.
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleteFavorites.isPending}
              onClick={(event) => {
                // Keep the dialog open until the server confirms, so that a failure can show.
                event.preventDefault();
                deleteFavorites.mutate(undefined, {
                  onSuccess: () => setConfirmingDelete(false),
                });
              }}
            >
              Delete favorites
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
