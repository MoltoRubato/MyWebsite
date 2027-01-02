/* ============================================================
   numbers.ryanhuang.work — how often people use the projects.
   Golph tells it when a round gets its first shot, POW WOW when a
   fight gets its first punch, the Lyriks page and the Typesay page when
   somebody clicks a download, and ryanhuang.work when somebody enters
   its world:
   POST /<project> { play, person }, where `person` is the first time
   in that browser. What stays is two sums for each project, and
   nothing about a visitor.

   GET /totals          -> { golph: 1240 }, for the projects window:
                           only the projects that reached SHOW_FROM
   GET /?key=OWNER_KEY  -> the owner's page (page.ts). The browser
                           keeps the key, so GET / opens it from then on.

   A Worker of its own beside the site, because the sums need a
   Durable Object. From this folder: npx wrangler dev, and to put it
   live npx wrangler deploy. OWNER_KEY is a secret of letters and
   digits (npx wrangler secret put OWNER_KEY).
   ============================================================ */
import { ownerPage } from "./page";

export interface Project {
  id: string;
  name: string;
  /** The page that may count for it. */
  site: string;
  /** The game sites that run it too: a subdomain for each game on CrazyGames, one for all games on Y8 and on itch.io. */
  gameSite?: RegExp;
  /** What one play is. */
  unit: string;
  /** What Cloudflare Web Analytics counted before this counter, which does not know the people. */
  before?: { plays: number; from: string; to: string };
}
const PROJECTS: Project[] = [
  { id: "golph", name: "Golph", site: "https://golph.ryanhuang.work", gameSite: /^https:\/\/[\w.-]+\.((crazygames|y8)\.com|itch\.zone)$/, unit: "play" },
  { id: "powwow", name: "POW WOW", site: "https://powwow.ryanhuang.work", gameSite: /^https:\/\/[\w.-]+\.itch\.zone$/, unit: "fight" },
  { id: "lyriks", name: "Lyriks", site: "https://lyriks.ryanhuang.work", unit: "download" },
  { id: "typesay", name: "Typesay", site: "https://typesay.ryanhuang.work", unit: "download" },
  { id: "site", name: "ryanhuang.work", site: "https://ryanhuang.work", unit: "visit", before: { plays: 370, from: "30 June", to: "27 December" } },
];

export interface Sum {
  plays: number;
  /** Browsers that did it for the first time. */
  people: number;
}

// Minimal local declarations so the root tsc (DOM lib) checks this file
// without pulling in @cloudflare/workers-types.
interface State {
  storage: { get(id: string): Promise<Sum | undefined>; put(id: string, sum: Sum): Promise<void>; list(): Promise<Map<string, Sum>> };
}
export interface Env {
  TALLY: { idFromName(name: string): unknown; get(id: unknown): { fetch(url: string, init?: RequestInit): Promise<Response> } };
  LIMIT: { limit(o: { key: string }): Promise<{ success: boolean }> };
  SHOW_FROM: number;
  OWNER_KEY?: string;
}

/** The sum of each project. One object holds them all, so no two plays write over each other. */
export class Tally {
  constructor(private readonly state: State) {}

  async fetch(req: Request): Promise<Response> {
    const { storage } = this.state;
    if (req.method !== "POST") return Response.json(Object.fromEntries(await storage.list()));
    const { id, plays, people } = (await req.json()) as Sum & { id: string };
    const before = (await storage.get(id)) ?? { plays: 0, people: 0 };
    await storage.put(id, { plays: before.plays + plays, people: before.people + people });
    return new Response(null, { status: 204 });
  }
}

const tally = (env: Env): ReturnType<Env["TALLY"]["get"]> => env.TALLY.get(env.TALLY.idFromName("all"));

/** What each project has so far, with what came before this counter. */
async function read(env: Env): Promise<Record<string, Sum>> {
  const kept = (await (await tally(env).fetch("https://tally/")).json()) as Record<string, Sum>;
  return Object.fromEntries(
    PROJECTS.map(({ id, before }) => {
      const { plays, people } = kept[id] ?? { plays: 0, people: 0 };
      return [id, { plays: plays + (before?.plays ?? 0), people }];
    }),
  );
}

const isOwner = (req: Request, env: Env): boolean => !!env.OWNER_KEY && (req.headers.get("Cookie") ?? "").split("; ").includes(`owner=${env.OWNER_KEY}`);
const notFound = (): Response => new Response("Not found", { status: 404 });

async function count(req: Request, env: Env, project: Project): Promise<Response> {
  const origin = req.headers.get("Origin") ?? "";
  const answer = (status: number): Response => new Response(null, { status, headers: { "Access-Control-Allow-Origin": origin } });
  if (origin !== project.site && !project.gameSite?.test(origin)) return new Response(null, { status: 403 });
  if (!(await env.LIMIT.limit({ key: req.headers.get("CF-Connecting-IP") ?? "" })).success) return answer(429);
  const told = (await req.json().catch(() => null)) as { play?: unknown; person?: unknown } | null;
  const plays = Number(told?.play === true), people = Number(told?.person === true);
  if (!plays && !people) return answer(400);
  await tally(env).fetch("https://tally/", { method: "POST", body: JSON.stringify({ id: project.id, plays, people }) });
  return answer(204);
}

async function totals(env: Env): Promise<Response> {
  const sums = await read(env);
  const shown = PROJECTS.filter(({ id }) => sums[id].plays >= env.SHOW_FROM).map(({ id }) => [id, sums[id].plays]);
  return Response.json(Object.fromEntries(shown), { headers: { "Access-Control-Allow-Origin": "*", "Cache-Control": "public, max-age=5" } });
}

async function owner(req: Request, env: Env, key: string | null): Promise<Response> {
  if (key && key === env.OWNER_KEY) {
    // 400 days is the longest that a browser keeps a cookie
    return new Response(null, { status: 303, headers: { Location: "/", "Set-Cookie": `owner=${key}; Max-Age=34560000; Path=/; HttpOnly; Secure; SameSite=Lax` } });
  }
  if (!isOwner(req, env)) return notFound();
  return new Response(ownerPage(PROJECTS, await read(env)), {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
  });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname, searchParams } = new URL(req.url);
    const project = PROJECTS.find(({ id }) => pathname === `/${id}`);
    if (req.method === "POST" && project) return count(req, env, project);
    if (req.method === "GET" && pathname === "/totals") return totals(env);
    if (req.method === "GET" && pathname === "/") return owner(req, env, searchParams.get("key"));
    return notFound();
  },
};
