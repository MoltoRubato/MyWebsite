/* ============================================================
   COUNT — tells numbers.ryanhuang.work (numbers/worker.ts) that somebody
   entered the world, so that the projects window can say how often people
   do. The message says only that, and if it is the first time in this browser.
   ============================================================ */
const HOST = "ryanhuang.work";
const KEY = "site.counted";

/** Was it counted before, in this tab or in this browser? Undefined if the browser keeps nothing. */
function countedIn(name: "sessionStorage" | "localStorage"): boolean | undefined {
  try {
    const store = globalThis[name];
    if (store.getItem(KEY)) return true;
    store.setItem(KEY, "1");
    return false;
  } catch {
    return undefined;
  }
}

/** One tab is one visit, however often the page is loaded again. Only the live site counts. */
export function countVisit(): void {
  if (location.hostname !== HOST || countedIn("sessionStorage")) return;
  fetch("https://numbers.ryanhuang.work/site", {
    method: "POST",
    keepalive: true,
    body: JSON.stringify({ play: true, person: countedIn("localStorage") === false }),
  }).catch(() => {});
}
