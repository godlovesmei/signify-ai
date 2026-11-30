"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { usePathname } from "@/i18n/navigation";

export default function DocumentationMotion({ children }: { children: ReactNode }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const pathname = usePathname();

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const elements = Array.from(
      root.querySelectorAll<HTMLElement>("[data-animate]")
    );
    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches;

    // Batch all DOM reads before writes to avoid forced synchronous layouts.
    const thresholdY = window.innerHeight * 0.9;
    const initiallyVisible = prefersReducedMotion
      ? elements
      : elements.filter((element) => element.getBoundingClientRect().top <= thresholdY);

    initiallyVisible.forEach((element) => element.classList.add("is-visible"));

    if (prefersReducedMotion) return;

    root.dataset.motionReady = "true";

    const revealHashTarget = () => {
      const hash = window.location.hash.slice(1);
      if (!hash) return;
      const target = document.getElementById(hash);
      if (target) {
        target.classList.add("is-visible");
        target
          .querySelectorAll<HTMLElement>("[data-animate]")
          .forEach((child) => child.classList.add("is-visible"));
      }
    };

    revealHashTarget();
    window.addEventListener("hashchange", revealHashTarget);

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;

          entry.target.classList.add("is-visible");
          observer.unobserve(entry.target);
        });
      },
      { rootMargin: "0px 0px -10% 0px", threshold: 0.08 }
    );

    elements
      .filter((element) => !element.classList.contains("is-visible"))
      .forEach((element) => observer.observe(element));

    return () => {
      window.removeEventListener("hashchange", revealHashTarget);
      observer.disconnect();
    };
  }, [pathname]);

  return (
    <div ref={rootRef} className="documentation-motion">
      {children}
      <style jsx global>{`
        .documentation-motion h2,
        .documentation-motion h3 {
          font-family: var(--font-family-body);
        }

        .documentation-motion[data-motion-ready="true"] [data-animate] {
          opacity: 1;
          transform: translate3d(0, 18px, 0);
          transition:
            opacity var(--duration-slow) var(--ease-cohere),
            transform var(--duration-slow) var(--ease-cohere);
          transition-delay: var(--delay, 0ms);
        }

        .documentation-motion[data-motion-ready="true"]
          [data-animate].is-visible {
          opacity: 1;
          transform: none;
        }

        @media (prefers-reduced-motion: reduce) {
          .documentation-motion [data-animate] {
            opacity: 1;
            transform: none;
          }
        }
      `}</style>
    </div>
  );
}
