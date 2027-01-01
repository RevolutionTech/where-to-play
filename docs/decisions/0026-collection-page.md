# 0026: A Page for Each Collection

Status: accepted (2026-12-31)

## Context

Users want to see all games of one cafe or convention, and to find a game to play there. A collection can have thousands of games. The owner of the site wants to hear when a collection is out of date.

## Options Considered

Who can see the list of games:

- **Everybody.** No account is necessary. A shared cache can keep each answer, but each set of filters is a different URL, so the cache rarely has it.
- **Signed-in users.** The user needs an account. The site already has sign-in ([0024](0024-sign-in-and-favorites.md)).

How a user reports an old collection:

- **A Google Form.** No new server code and no storage. The site already uses one to request a collection.
- **Our own route and table.** We must store the reports, and protect the route from spam.

## Decision

- **Each collection has a page at `/places/$slug`.** Everybody sees the details of the collection, its number of games, and the date of its last import.
- **Only signed-in users see the list of games.** The data is public at its source. The sign-in is a product choice: an account is the base for features that use the games of the user. It also keeps automatic readers of the full lists low, because each search reads the database.
- **The list comes from the database.** The server does not ask BoardGameGeek for it.
- **The list answers have no shared cache.** A shared cache gives a saved answer to each request for the same URL, with or without a token. A cached list would thus also go to users who are not signed in. The details of the collection are public, so a shared cache keeps them.
- **`/api/places/:slug` and `/api/places/:slug/games` give the same answer for an unknown slug and a private collection.** An admin uses the same routes under `/api/admin` ([0025](0025-admin-private-collections.md)).
- **The search matches each name of a game, and also its primary name.** A name in `bgg.game_names` belongs to one game only, so a second game with the same name has no row there for it.
- **The “Tell us” link fills in the Google Form.** It gives the name of the collection, and the name and email address of a signed-in user.
- **The link never has the name of a private collection.** Private collections name individuals ([0004](0004-private-collections.md)). A URL stays in the browser history, and Google gets it when the form opens.

## Consequences

- A user must sign in to search a collection. Without sign-in settings, the page does not show the list.
- The list of places no longer links to the websites of collections. The link is on the page of each collection.
- Google gets the name and email address of a signed-in user when the form opens. The privacy page says this.
- A report about a private collection does not say which collection it is about. The admin must say it in the form.
- The form has fixed field IDs. A change to a field of the form can break the link.
