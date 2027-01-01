# Deployment

Production runs on Vercel. See [0006](decisions/0006-deployment.md) for why. After the one-time setup below, each push to `main` deploys when CI passes (`.github/workflows/deploy.yml`).

## One-Time Setup

### Supabase

You need two connection strings. Find them under **Connect** in the Supabase dashboard.

- **Transaction pooler** (port 6543): for the Vercel function.
- **Session pooler** (port 5432): for migrations and the collection importer in GitHub Actions. GitHub runners have no IPv6, so they cannot use the direct connection.

### Vercel

1. Create a Vercel project from this repository. Keep the root directory at the repo root. `vercel.json` sets the build.
2. Under **Settings → Environment Variables**, add these for **Production**:
   - `DATABASE_URL`: the transaction pooler connection string.
   - `BGG_API_TOKEN`
   - `SUPABASE_URL`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_PUBLISHABLE_KEY`: only for [sign-in](#sign-in-and-favorites).
3. Create an access token under **Account Settings → Tokens**.
4. Run `pnpm dlx vercel link` from the repo root. Then read `orgId` and `projectId` from `.vercel/project.json`. Git ignores this file.

### GitHub

In **Settings → Environments → production**, add these secrets:

- `VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`
- `DATABASE_URL`: the session pooler connection string. The importer uses it too.

Then run the **Deploy** workflow from the Actions tab.

### Domain

1. In Vercel, open **Settings → Domains** and add the domain. Vercel shows the DNS records that it needs.
2. In Namecheap, open **Domain List → Manage → Advanced DNS** and add them:
   - For a subdomain (`play.example.com`): a `CNAME` record with the value that Vercel shows.
   - For the bare domain (`example.com`): an `A` record with the IP address that Vercel shows, or an `ALIAS` record.
3. Wait until Vercel shows the domain as valid. Vercel then issues the HTTPS certificate.
4. In GitHub, under **Settings → Secrets and variables → Actions → Variables**, set `PRODUCTION_URL` to the site URL, for example `https://play.example.com`. The daily health check (`.github/workflows/health-check.yml`) uses it.

## Sign-In and Favorites

Sign-in is optional. Without the settings below, the site has no sign-in and no favorites. See [0024](decisions/0024-sign-in-and-favorites.md).

The Supabase project is shared with bg-shortlist, so each auth setting applies to both apps.

### Variables

Add these in Vercel, for **Production**. All three are public values.

- `SUPABASE_URL`: the project URL. The server uses it to check access tokens.
- `VITE_SUPABASE_URL`: the same URL, for the client.
- `VITE_SUPABASE_PUBLISHABLE_KEY`: the publishable key. Never use a secret key.

The client gets the `VITE_` values at build time, so deploy again after you change one. Never set `SUPABASE_JWT_SECRET` in Vercel. The server does not start in production when it is set.

### Google Provider

1. In Google Cloud, open **APIs & Services → OAuth consent screen**. Set the app name, the site URL, and the privacy page (`https://<domain>/privacy`). Publish the app.
2. Under **Credentials**, create an **OAuth client ID** of the type **Web application**. Add the callback URL that Supabase shows for its Google provider (`https://<project>.supabase.co/auth/v1/callback`) as an authorized redirect URI.
3. In Supabase, open **Authentication → Providers → Google**. Enter the client ID and the client secret, and enable the provider.

### Redirect URL

In Supabase, open **Authentication → URL Configuration**. Add `https://<domain>/**` to **Redirect URLs**. The user comes back to the page where the sign-in started. The **Site URL** is the fallback for both apps when a redirect URL is not in this list, so add the URL of each app.

### Launch Order

1. Deploy the migration for step 3 of [0022](decisions/0022-bg-shortlist-organizer-role.md) to production.
2. Deploy this app. The migration creates the favorites tables.
3. Set up the Google provider and the redirect URL.
4. Add the three variables in Vercel, and deploy again.
5. Turn on sign-up in Supabase (**Authentication → Sign In / Providers → Allow new users to sign up**). Do this last.

### Admin

An admin also sees the private collections. See [0025](decisions/0025-admin-private-collections.md).

1. Sign in to the site once with the account of the admin.
2. In Supabase, open **Authentication → Users** and copy the user ID of that account.
3. In Vercel, add `ADMIN_USER_IDS` with that ID, for **Production**. Put commas between two or more IDs.
4. Deploy again.

To remove an admin, remove the ID from `ADMIN_USER_IDS`, and deploy again.

## Operations

- **Deploy by hand:** run the **Deploy** workflow from the Actions tab.
- **Roll back:** in Vercel, open **Deployments**, select an earlier production deployment, and select **Promote**. A rollback does not undo migrations.
- **Logs:** in Vercel, open the project and select **Logs**.
- **Check the shared cache:** a response from `/api/games` has the header `x-vercel-cache: HIT` when the CDN served it.
