import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Auth } from "@/lib/auth";
import {
  type BggAccount,
  listRequestMessage,
  useBggAccount,
  useBggListRequest,
  useUnlinkBggAccount,
} from "@/lib/bgg-account";
import { countOf } from "@/lib/count-of";
import { formatDate } from "@/lib/format-date";

const PENDING_MESSAGE = "Getting your list from BoardGameGeek. This can take a few seconds.";

type Props = {
  auth: Auth;
  userId: string;
  /** Runs after a successful link. */
  onLinked?: () => void;
};

export function BggAccountDialog(
  props: Props & { open: boolean; onOpenChange: (open: boolean) => void },
) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <BggAccountDialogBody auth={props.auth} userId={props.userId} onLinked={props.onLinked} />
      </DialogContent>
    </Dialog>
  );
}

// The content mounts only while the dialog is open, so a closed dialog stops its requests.
function BggAccountDialogBody({ auth, userId, onLinked }: Props) {
  const account = useBggAccount(auth, userId);
  const linked = account.data?.account;
  const [justLinked, setJustLinked] = useState(false);
  const handleLinked = () => {
    setJustLinked(true);
    onLinked?.();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{linked ? "BoardGameGeek account" : "Link BoardGameGeek account"}</DialogTitle>
        <DialogDescription>
          We read the public Want to Play list of this username. We never need your BoardGameGeek
          password.
        </DialogDescription>
      </DialogHeader>
      {linked ? (
        <LinkedAccount auth={auth} userId={userId} account={linked} justLinked={justLinked} />
      ) : linked === null ? (
        <LinkForm auth={auth} userId={userId} onLinked={handleLinked} />
      ) : account.isError ? (
        <ErrorMessage>Your account did not load. Close this and try again.</ErrorMessage>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          Loading your account
        </p>
      )}
    </>
  );
}

function LinkForm({ auth, userId, onLinked }: Props) {
  const [username, setUsername] = useState("");
  const link = useBggListRequest(auth, userId);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (username.trim() !== "") link.start({ username: username.trim(), onSuccess: onLinked });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <div className="flex flex-col gap-2">
        <Label htmlFor="bgg-username">BoardGameGeek username</Label>
        <Input
          id="bgg-username"
          value={username}
          onChange={(event) => setUsername(event.target.value)}
          maxLength={64}
          required
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
      </div>
      {link.error ? <ErrorMessage>{listRequestMessage(link.error)}</ErrorMessage> : null}
      <PendingMessage isPending={link.isPending} />
      <Button type="submit" size="lg" disabled={link.isPending}>
        Link account
      </Button>
    </form>
  );
}

function LinkedAccount({
  auth,
  userId,
  account,
  justLinked,
}: {
  auth: Auth;
  userId: string;
  account: BggAccount;
  justLinked: boolean;
}) {
  const refresh = useBggListRequest(auth, userId);
  const unlink = useUnlinkBggAccount(auth, userId);

  return (
    <div className="flex flex-col gap-3">
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">Username</dt>
        <dd className="break-all">{account.username}</dd>
        <dt className="text-muted-foreground">Want to Play</dt>
        <dd>{countOf(account.gameCount, "game")}</dd>
        <dt className="text-muted-foreground">Last updated</dt>
        <dd>{formatDate(account.syncedAt)}</dd>
      </dl>
      {refresh.error ? <ErrorMessage>{listRequestMessage(refresh.error)}</ErrorMessage> : null}
      {unlink.isError ? (
        <ErrorMessage>We could not unlink the account. Try again.</ErrorMessage>
      ) : null}
      <PendingMessage isPending={refresh.isPending} />
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          variant="outline"
          size="lg"
          disabled={refresh.isPending || unlink.isPending}
          onClick={() => unlink.mutate()}
        >
          Unlink
        </Button>
        {justLinked ? (
          <DialogClose asChild>
            <Button ref={focusOnMount} size="lg">
              Done
            </Button>
          </DialogClose>
        ) : (
          <Button size="lg" disabled={refresh.isPending} onClick={() => refresh.start()}>
            Refresh list
          </Button>
        )}
      </div>
    </div>
  );
}

// Defined outside the component, so that React calls it only when the button appears.
function focusOnMount(button: HTMLButtonElement | null) {
  button?.focus();
}

function PendingMessage({ isPending }: { isPending: boolean }) {
  // The region stays in the page, so that screen readers announce the text when it appears.
  return (
    <p role="status" className="text-sm text-muted-foreground empty:hidden">
      {isPending ? PENDING_MESSAGE : null}
    </p>
  );
}

function ErrorMessage({ children }: { children: string }) {
  return (
    <p role="alert" className="text-sm text-destructive">
      {children}
    </p>
  );
}
