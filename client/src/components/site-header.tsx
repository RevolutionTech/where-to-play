import { Link } from "@tanstack/react-router";
import { AccountControl } from "@/components/account-control";

export function SiteHeader() {
  return (
    <div className="flex items-center justify-between gap-4">
      <Link
        to="/"
        className="flex w-fit items-center gap-2 text-lg font-bold tracking-tight text-brand-navy"
      >
        <img src="/logo.png" alt="" className="size-9" />
        Where to Play
      </Link>
      <AccountControl />
    </div>
  );
}
