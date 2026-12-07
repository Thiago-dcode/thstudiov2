"use client";

import { ArrowUp } from "lucide-react";

/**
 * Scrolls the page back to the top. A button, not an `<a href="#top">`: once the URL already ends
 * in `#top`, a second click on that link is a same-URL navigation and the router does nothing, so
 * it only ever worked once. Focus moves to `<main>` so keyboard and screen-reader users land at the
 * start of the content, not on a button that is now off-screen.
 */
export const BackToTopButton = ({ label }: { label: string }) => {
  const scrollToTop = () => {
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });

    const main = document.querySelector("main");
    if (main) {
      if (!main.hasAttribute("tabindex")) main.setAttribute("tabindex", "-1");
      main.focus({ preventScroll: true });
    }
  };

  return (
    <button
      type="button"
      onClick={scrollToTop}
      className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 text-xs uppercase tracking-wider text-text-muted transition-colors hover:text-text focus-visible:text-text"
    >
      <ArrowUp className="size-3.5" aria-hidden />
      {label}
    </button>
  );
};
