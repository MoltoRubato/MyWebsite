/* ============================================================
   Cloudflare Pages Function: /bundle/*
   Serves the built files as they are, except one that is not there.
   Pages answers a missing file with the home page and a 200, and
   public/_headers lets /bundle/* be kept for a year. During a release
   the new page can ask a server that still has the old files, so the
   page itself was once saved as the style sheet and the site showed
   up unstyled. A missing file is a 404 that nobody may save.
   ============================================================ */
interface PagesContext {
  next(): Promise<Response>;
}

export async function onRequest(ctx: PagesContext): Promise<Response> {
  const res = await ctx.next();
  if (!res.headers.get("Content-Type")?.includes("text/html")) return res;
  return new Response("Not found", { status: 404, headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } });
}
