# 0025: Private Collections for Admins

Status: accepted (2026-12-31)

## Context

The public site does not show private collections ([0004](0004-private-collections.md)). The owner of the site wants to see them on the site. The site now has sign-in ([0024](0024-sign-in-and-favorites.md)). There is one admin for now.

## Options Considered

How the server knows who is an admin:

- **An environment variable with the user IDs.** No migration and no new code to manage admins. A change needs a new deploy.
- **A database table.** A change needs no deploy. It needs a migration, and a way to add and remove rows.
- **A role in the `app_metadata` of Supabase Auth.** The role comes in the access token. The Supabase project is shared with bg-shortlist, so the role is on an account of both apps. A removed role stays in a token until the token expires.

## Decision

- **`ADMIN_USER_IDS` holds the Supabase user IDs of the admins, with commas between them.** When it is empty or missing, there is no admin.
- **The server compares it with the user ID from the verified token.** A user ID never comes from the request.
- **Admins have their own URLs: `/api/admin/games`, `/api/admin/games/:bggId`, and `/api/admin/places`, which also has the routes of each collection ([0026](0026-collection-page.md)).** A shared CDN cache keeps the answers of the public URLs and gives them to every user. So a public URL must never choose its answer from a token.
- **The admin URLs answer 401 without a token and 403 to other users.** No cache keeps their answers.
- **`GET /api/me` says whether the signed-in user is an admin.** The client uses the admin URLs only after a yes. Until then, it uses the public URLs, so other users do not wait.
- **An admin can make a private collection a favorite.**

## Consequences

- Each new route that reads collections must say which collections it shows.
- To add or remove an admin, change `ADMIN_USER_IDS` and deploy again.
- An admin sees the public data first. The private collections appear when the admin data arrives.
- A person who gets the session of an admin can read the private collections.
