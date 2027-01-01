# 0027: Link a BoardGameGeek Account

Status: accepted (2026-12-31)

## Context

A user wants to see the games of a collection that are on the user's "Want to Play" list on BoardGameGeek (BGG). The app must thus know the BGG username of the user, and read the list of that username.

BGG shows the list of each user publicly. The app knows no OAuth at BGG, so BGG cannot tell us that a username belongs to a user. BGG answers 202 while it prepares a list. In a test, the list arrived after about 4 seconds.

## Options Considered

How to prove that the username belongs to the user:

- **Ask for the BGG password.** It proves ownership. We would handle a password of another site, and we do not want that risk.
- **Ask the user to put a code on the BGG profile.** It proves ownership with no password. It adds steps for the user, and code for us, to protect data that is public.
- **No proof.** The user types a username.

Where the list comes from:

- **Ask BGG at each search.** The list is always current. Each search waits for BGG, and fails when BGG is down.
- **Store a copy.** A search reads only our database. The copy can be old.

When the copy changes:

- **A nightly job.** It asks BGG for each linked user, also for users who do not come back.
- **On use.** The app reads the list again when the user uses it.

## Decision

- **No proof of ownership.** The app reads only what BGG shows publicly for a username. It never asks for a BGG password.
- **The app stores a copy of the list.** One request to BGG gets the games and the expansions. The copy changes only when BGG sends a complete list.
- **The tables `bgg_accounts` and `want_to_play_games` are in `where_to_play`, not in `bgg`.** bg-shortlist reads all rows in `bgg`, and these are rows of one user. Row level security is on, with no policy and no grant, as for favorites ([0024](0024-sign-in-and-favorites.md)).
- **The list is refreshed on use.** When the filter is on and the copy is more than one day old, the client asks for a new one. The user can also ask for one. A refresh less than one minute after the last successful read does not ask BGG.
- **`bgg_id` in `want_to_play_games` has no foreign key to `bgg.games`.** The list can have games that the app does not store yet. They match as soon as a collection adds them.
- **The filter is a parameter of the list of games of a collection, `wantToPlay`.** No cache keeps that list ([0026](0026-collection-page.md)), so its answer can depend on the user.
- **The client asks again while BGG prepares a list.** The server does not keep the request open. It answers 202, and the client waits 3 seconds between tries, for about one minute.

## Consequences

- A user can link the username of another person, and see which games of a collection that person wants to play. BGG shows the same list to everybody.
- The list can be up to one day old without a notice. The page shows its date.
- The 1-minute rule applies to a refresh only. A signed-in user can make the server ask BGG again with each new link.
- If BGG stops showing lists publicly, the link stops working.
- When an account is deleted by hand, delete its row in `bgg_accounts` too. The list goes with it.
