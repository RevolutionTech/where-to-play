# 0024: Sign-In and Favorites

Status: accepted (2026-12-31)

## Context

Users want their usual places first on the game page and the places page. A favorite must follow the user from one device to another, so the app needs accounts.

The database is in a Supabase project that bg-shortlist also uses. The organizer of bg-shortlist signs in with Supabase Auth ([0013](0013-shared-collections-read-access.md), [0022](0022-bg-shortlist-organizer-role.md)). The app must stay cheap to run, and the public game responses must stay in the shared CDN cache.

## Options Considered

- **Supabase Auth in the shared project.** Free, and it is there already. The two apps share the accounts and the auth settings. Each public user gets the `authenticated` role, so that role must not read data of the organizer ([0022](0022-bg-shortlist-organizer-role.md)).
- **Supabase Auth in a separate project.** The two apps share nothing. It needs a second project, and a free account has a limit of two active projects. It also pauses when it is idle.
- **Better Auth.** An auth library that runs in our server. We would own the user tables, the sessions, and their security. It is more code to keep correct.
- **Clerk or Auth0.** Hosted and complete. They add a second service and its limits and terms, for one button.

## Decision

- **Supabase Auth in the shared project, with Google only.** The app keeps no passwords.
- **The browser uses supabase-js only to sign in and to get the access token.** All data goes through our server. It checks the token with the public keys of the project, and accepts only the audience and role `authenticated` with a user ID in `sub`.
- **The server filters each favorites query by the user ID from the token.** It connects as the table owner, so row level security does not do this. A user ID never comes from the request.
- **Two tables, `favorite_collections` and `favorite_digital_platforms`, in `where_to_play`.** Row level security is on, with no policy and no grant, so only the server reads them. `user_id` has no foreign key to `auth.users`, because local development and CI use plain PostgreSQL, which has no `auth` schema.
- **Favorites have their own routes under `/api/me/favorites`, which no cache keeps.** The responses under `/api/games` and `/api/places` are the same for every user and stay in the CDN cache. The list of games of a collection is an exception: only signed-in users get it, no cache keeps it ([0026](0026-collection-page.md)), and its "Want to Play" filter depends on the user ([0027](0027-bgg-account-link.md)). Admins have separate routes under `/api/admin` ([0025](0025-admin-private-collections.md)).
- **A user removes favorites one at a time, with the star.** The places page (`/places`) lists all public places, and also the private collections for an admin. No route deletes all favorites at once.
- **A collection that becomes private leaves the lists, and its favorites stay in the database.** The favorites show again if the collection becomes public again. A `DELETE` for its slug still removes the favorite of the user, and answers 204 as for any slug. An admin still sees the collection and its favorite ([0025](0025-admin-private-collections.md)).
- **Sign-in is optional.** It is necessary only for favorites, for the list of games of a collection ([0026](0026-collection-page.md)), and for a linked BoardGameGeek account ([0027](0027-bgg-account-link.md)). Without its settings, the client shows no sign-in, and the server answers 401 to these routes. So the code can deploy before the settings exist.
- **Sign-out ends this browser's session only.** The default of supabase-js also ends the sessions in bg-shortlist.

## Consequences

- Public sign-up must stay off until the migration for step 3 of [0022](0022-bg-shortlist-organizer-role.md) is in production.
- The auth settings of the project apply to both apps: sign-up, CAPTCHA, passkeys, the Site URL, the redirect URLs, and the rate limits. Check bg-shortlist before you change one.
- This app deletes favorites only. It does not delete an account, because the account is shared, and its deletion also removes the access to bg-shortlist. A person deletes an account by hand, on request.
- When an account is deleted by hand, its favorites stay. Delete them from both tables too. Delete its row in `bgg_accounts` too ([0027](0027-bgg-account-link.md)).
- A favorite of a collection or a family goes away when the collection or the family is deleted.
- A digital platform can be a favorite only when `bgg.families` has it. A game page that gets its data from BoardGameGeek ([0023](0023-game-page-from-database.md)) can show a platform that the database does not have. Its star then shows an error.
- The server needs the public keys to check a token. When it cannot get them, it answers 503.
