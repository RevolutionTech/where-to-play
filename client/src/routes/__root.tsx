import type { QueryClient } from "@tanstack/react-query";
import {
  createRootRouteWithContext,
  Link,
  Outlet,
  useMatches,
  useParams,
} from "@tanstack/react-router";
import { SessionProvider, useSession } from "@/components/session";
import { SignInError } from "@/components/sign-in-error";
import type { Auth } from "@/lib/auth";
import { useCollection } from "@/lib/collection";

const REQUEST_COLLECTION_FORM_URL =
  "https://docs.google.com/forms/d/e/1FAIpQLSeHI7dHt4y1ZyuO1WPnh8zQaZZTTQku1L92HOzWf9hUtjo_Tg/viewform";
const OUTDATED_COLLECTION_FORM_URL =
  "https://docs.google.com/forms/d/e/1FAIpQLScJ6Et7rlSlRAqun9P-yXqKaJtPMIyRJy9ucP5uZne-rjGK6Q/viewform";

export const Route = createRootRouteWithContext<{
  queryClient: QueryClient;
  auth: Auth | null;
}>()({
  component: RootLayout,
});

function RootLayout() {
  const { auth } = Route.useRouteContext();
  return (
    <SessionProvider auth={auth}>
      <div className="flex min-h-screen flex-col border-t-4 border-brand-teal bg-background text-foreground">
        <div className="flex-1">
          <SignInError />
          <Outlet />
        </div>
        <footer className="flex flex-col items-center gap-4 border-t px-4 py-6 text-center">
          <FooterPrompt />
          {/* BGG's API terms require this logo, linked to BGG, on public apps. */}
          <a href="https://boardgamegeek.com" target="_blank" rel="noreferrer">
            <img src="/powered-by-bgg.svg" alt="Powered by BGG" className="h-9 w-auto" />
          </a>
          <Link
            to="/privacy"
            className="text-sm text-muted-foreground underline underline-offset-4"
          >
            Privacy
          </Link>
        </footer>
      </div>
    </SessionProvider>
  );
}

function FooterPrompt() {
  const prompt = useMatches({
    select: (matches) =>
      matches.find((match) => match.staticData.footerPrompt)?.staticData.footerPrompt,
  });
  if (prompt === "requestCollection") {
    return (
      <FooterQuestion
        question="Know a cafe or convention that is missing?"
        linkText="Request a collection"
        href={REQUEST_COLLECTION_FORM_URL}
      />
    );
  }
  return prompt === "reportOutdatedCollection" ? <OutdatedCollectionPrompt /> : null;
}

function OutdatedCollectionPrompt() {
  const { slug = "" } = useParams({ strict: false });
  const session = useSession();
  const state = useCollection(slug);
  if (state.status !== "loaded") return null;

  const formUrl = new URL(OUTDATED_COLLECTION_FORM_URL);
  const answers = new URLSearchParams({ usp: "pp_url" });
  // Private collections name individuals, so their names must not go into a URL.
  if (!state.collection.isPrivate) answers.set("entry.1368117812", state.collection.name);
  if (session.status === "signedIn") {
    if (session.user.name) answers.set("entry.930792668", session.user.name);
    if (session.user.email) answers.set("entry.257574145", session.user.email);
  }
  formUrl.search = answers.toString();

  return (
    <FooterQuestion question="Something out of date?" linkText="Tell us" href={formUrl.href} />
  );
}

function FooterQuestion(props: { question: string; linkText: string; href: string }) {
  return (
    <p className="text-sm text-muted-foreground">
      {props.question}{" "}
      <a
        href={props.href}
        target="_blank"
        rel="noreferrer"
        className="font-medium text-brand-teal underline underline-offset-4"
      >
        {props.linkText}
      </a>
    </p>
  );
}
