import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

const CONTACT_EMAIL = "where-to-play@googlegroups.com";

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
      <p>
        You can search for games without an account. Sign-in is only for favorites, for the list of
        games in a collection, and for your linked BoardGameGeek account.
      </p>

      <Section title="What we store when you sign in">
        <p>
          Your email address and your basic Google profile (your name and picture), and the places
          that you make favorites. Supabase Auth keeps the account. Your browser keeps you signed
          in.
        </p>
      </Section>
      <Section title="How we use it">
        <p>
          Only to sign you in, to show your favorites, to show you the games in a collection, to
          filter them by your Want to Play list, and to fill in the form below. We do not sell it.
          We share it only through that form, and we send your BoardGameGeek username to
          BoardGameGeek to read your list. Supabase and Vercel host this site, so they process it
          for us.
        </p>
      </Section>
      <Section title="Link a BoardGameGeek account">
        <p>
          When you link an account, we store your BoardGameGeek username and a copy of your Want to
          Play list. We read only what BoardGameGeek shows publicly, and we never ask for your
          BoardGameGeek password. We read the list again when you ask for it, and when you use the
          filter and our copy is more than a day old.
        </p>
        <p>
          To delete both, open the Account menu, select “BoardGameGeek account”, and then select
          “Unlink”.
        </p>
      </Section>
      <Section title="Tell us about a collection that is out of date">
        <p>
          The “Tell us” link on the page of a collection opens a Google Form. When you are signed
          in, the link fills in your name and email address, so Google gets them when the form
          opens. We receive them only if you send the form.
        </p>
      </Section>
      <Section title="Delete your favorites">
        <p>
          Sign in, open the Account menu, and select “My favorites”. Then select the star of each
          place to remove it.
        </p>
      </Section>
      <Section title="Delete your account">
        <p>
          Send an email to{" "}
          <a
            href={`mailto:${CONTACT_EMAIL}`}
            className="font-medium text-brand-teal underline underline-offset-4"
          >
            {CONTACT_EMAIL}
          </a>{" "}
          from the address that you sign in with. We then delete your account, your favorites, your
          BoardGameGeek username, and the copy of your Want to Play list.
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
