import type { Auth } from "@/lib/auth";

export type HttpAnswer = Pick<Response, "ok" | "status">;

export class RequestFailedError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Request failed with status ${status}`);
    this.status = status;
  }
}

export class SessionRejectedError extends Error {}

/** Sends a request with the user's token. */
export async function sendAsUser<Answer extends HttpAnswer>(
  auth: Auth,
  send: (options: { headers: Record<string, string> }) => Promise<Answer>,
) {
  const accessToken = await auth.getAccessToken();
  if (!accessToken) throw new Error("There is no access token.");

  const response = await send({ headers: { Authorization: `Bearer ${accessToken}` } });
  if (response.status === 401) {
    // The server does not accept the session, so it is of no more use.
    await auth.signOut();
    throw new SessionRejectedError();
  }
  if (!response.ok) throw new RequestFailedError(response.status);
  return response;
}
