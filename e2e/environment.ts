// Ports differ from `pnpm dev` (5173 and 3000) and from the ports Vite tries when 5173 is
// taken. This way the tests never reach a dev server that reads the dev database.
export const clientPort = 5273;
export const serverPort = 3100;
export const fakeBggPort = 3101;

// The client gets this as the Supabase project. Nothing listens there: a test signs in by
// giving the browser a session, so no request has to reach Supabase.
export const supabaseUrl = "http://localhost:3102";

/** The server treats the user with this ID as an admin. */
export const adminUserId = "00000000-0000-4000-8000-00000000ad01";

/** The server checks tokens with this secret, so a test can sign its own. */
export const jwtSecret = "e2e-jwt-secret-with-at-least-32-characters";

export const e2eDatabaseUrl =
  process.env.E2E_DATABASE_URL ?? "postgres://postgres:postgres@localhost:54329/where_to_play_e2e";
