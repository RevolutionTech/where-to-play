import "@testing-library/jest-dom/vitest";
import { cleanup } from "@testing-library/react";
import { afterEach } from "vitest";

// jsdom does not implement scrollTo, and the router calls it on navigation.
window.scrollTo = () => {};

// jsdom does not implement ResizeObserver, and the slider uses it to measure its thumbs.
window.ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

afterEach(cleanup);
