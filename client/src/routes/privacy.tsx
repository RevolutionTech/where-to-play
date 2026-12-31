import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { REQUEST_COLLECTION_FORM_URL } from "@/lib/links";

const REPOSITORY_ISSUES_URL = "https://github.com/RevolutionTech/where-to-play/issues";

export const Route = createFileRoute("/privacy")({
  component: PrivacyPage,
});

function PrivacyPage() {
  return (
    <main className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-10">
      <Link
        to="/"
        className="flex w-fit items-center gap-2 text-lg font-bold tracking-tight text-brand-navy"
      >
        <img src="/logo.png" alt="" className="size-9" />
        Where to Play
      </Link>
      <h1 className="text-3xl font-bold tracking-tight">Privacy</h1>
      <p>You can search for games without an account. Sign-in is only for favorites.</p>

      <Section title="What we store when you sign in">
        <p>
          Your email address and your basic Google profile (your name and picture), and the places
          that you make favorites. Supabase Auth keeps the account. Your browser keeps you signed
          in.
        </p>
      </Section>
      <Section title="How we use it">
        <p>
          Only to sign you in and to show your favorites. We do not sell it, and we do not share it.
          Supabase and Vercel host this site, so they process it for us.
        </p>
      </Section>
      <Section title="Delete your favorites">
        <p>Sign in, open the Account menu, and select “Delete my favorites”.</p>
      </Section>
      <Section title="Delete your account">
        <p>
          Open an <ExternalTextLink href={REPOSITORY_ISSUES_URL}>issue on GitHub</ExternalTextLink>{" "}
          or use the{" "}
          <ExternalTextLink href={REQUEST_COLLECTION_FORM_URL}>request form</ExternalTextLink>.
          GitHub issues are public, so do not put personal details in them.
        </p>
      </Section>
    </main>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function ExternalTextLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="font-medium text-brand-teal underline underline-offset-4"
    >
      {children}
    </a>
  );
}
