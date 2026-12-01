import { useMemo, useSyncExternalStore } from "react";
import { ID } from "./datasetFixtures";

// The isolated UI fixtures have a browser history but no Next.js router.
function subscribe(notify: () => void) {
  window.addEventListener("popstate", notify);
  return () => window.removeEventListener("popstate", notify);
}
const router = {
  push(href: string) { window.history.pushState(null, "", href); window.dispatchEvent(new PopStateEvent("popstate")); },
  replace(href: string) { window.history.replaceState(null, "", href); window.dispatchEvent(new PopStateEvent("popstate")); },
};
export function useRouter() { return router; }
export function useParams() { return { id: ID }; }
export function useSearchParams() {
  const search = useSyncExternalStore(subscribe, () => window.location.search);
  return useMemo(() => new URLSearchParams(search), [search]);
}
