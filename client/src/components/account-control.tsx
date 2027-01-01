import { Link } from "@tanstack/react-router";
import { UserRound } from "lucide-react";
import { useState } from "react";
import { BggAccountDialog } from "@/components/bgg-account-dialog";
import { useSession } from "@/components/session";
import { SignInDialog } from "@/components/sign-in-dialog";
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
import { useBggAccount } from "@/lib/bgg-account";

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
  const [bggDialogOpen, setBggDialogOpen] = useState(false);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="lg">
          <UserRound aria-hidden />
          Account
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel className="break-all">{user.email}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link to="/places">My favorites</Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => setBggDialogOpen(true)}>
          <BggAccountItemLabel auth={auth} userId={user.id} />
        </DropdownMenuItem>
        <DropdownMenuItem asChild>
          <Link to="/privacy">Privacy</Link>
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => auth.signOut()}>Sign out</DropdownMenuItem>
      </DropdownMenuContent>
      <BggAccountDialog
        auth={auth}
        userId={user.id}
        open={bggDialogOpen}
        onOpenChange={setBggDialogOpen}
      />
    </DropdownMenu>
  );
}

// A component of its own, so that the account loads only when the menu is open.
function BggAccountItemLabel({ auth, userId }: { auth: Auth; userId: string }) {
  const account = useBggAccount(auth, userId);
  return account.data?.account ? "BoardGameGeek account" : "Link BoardGameGeek account";
}
