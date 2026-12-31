import { fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { fakeAuth } from "@/test/fake-auth";
import { renderApp } from "@/test/render-app";

describe("a return from a sign-in that failed", () => {
  it("says so when the error is in the query", async () => {
    renderApp("/?error=server_error&error_description=Something+broke", fakeAuth().auth);

    expect(await screen.findByRole("alert")).toHaveTextContent("Sign-in did not work. Try again.");
  });

  it("says so when the error is in the hash", async () => {
    renderApp("/#error=server_error&error_description=Something+broke", fakeAuth().auth);

    expect(await screen.findByRole("alert")).toHaveTextContent("Sign-in did not work. Try again.");
  });

  it("says when new accounts are closed", async () => {
    renderApp(
      "/?error=access_denied&error_code=signup_disabled&error_description=Signups+not+allowed",
      fakeAuth().auth,
    );

    expect(await screen.findByRole("alert")).toHaveTextContent("new accounts are not open");
  });

  it("removes the message and the error from the address when the user closes it", async () => {
    const router = renderApp(
      "/?q=&error=server_error&error_description=Something+broke#error=server_error",
      fakeAuth().auth,
    );

    fireEvent.click(await screen.findByRole("button", { name: "Close message" }));

    await vi.waitFor(() => expect(screen.queryByRole("alert")).toBeNull());
    expect(router.state.location.href).not.toContain("error");
  });

  it("says nothing when sign-in is not set up", async () => {
    renderApp("/?error_description=Something+broke", null);

    expect(await screen.findByRole("searchbox")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign in" })).toBeNull();
  });
});
