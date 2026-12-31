import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createAuthFromEnvironment } from "./lib/auth";
import { createAppQueryClient, createAppRouter } from "./router";
import "./styles.css";

const queryClient = createAppQueryClient();
const router = createAppRouter(queryClient, createAuthFromEnvironment());

const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("Missing #root element in index.html");

createRoot(rootElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
