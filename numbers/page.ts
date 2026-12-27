/* The owner's page of numbers.ryanhuang.work: each project's number as a sentence to tell somebody.
   It wears the frames and fonts of the site, and takes them from there. */
import type { Project, Sum } from "./worker";

const SITE = "https://ryanhuang.work";

const figure = (n: number): string => `<b>${n.toLocaleString("en-AU")}</b>`;

function card({ name, unit, before }: Project, { plays, people }: Sum): string {
  const units = `${unit}${plays === 1 ? "" : "s"}`;
  const persons = `${figure(people)} ${people === 1 ? "person" : "people"}`;
  return `
    <section>
      <h2>${name}</h2>
      <p class="sum">${figure(plays)}</p>
      ${before ? `<p>${units} since ${before.from}</p><p>${persons} since ${before.to}</p>` : `<p>${units} by ${persons}</p>`}
    </section>`;
}

export function ownerPage(projects: Project[], sums: Record<string, Sum>): string {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Numbers</title>
<link rel="icon" href="${SITE}/favicon.ico">
<style>
  @font-face{font-family:Pixelify;src:url(${SITE}/fonts/pixelify-sans-v3-latin.woff2);font-weight:400 700}
  @font-face{font-family:Silkscreen;src:url(${SITE}/fonts/silkscreen-v6-400-latin.woff2)}
  *{box-sizing:border-box;margin:0}
  body{min-height:100vh;display:grid;grid-template-columns:minmax(0,720px);place-content:center;padding:16px 16px 22px;background:#3a3a50;color:#33241f;font:400 20px/24px Pixelify,sans-serif;font-variant-ligatures:none}
  main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,256px),1fr));gap:12px;padding:8px;border:16px solid #0000;border-image:url(${SITE}/assets/ui/kit/window.png) 16 16 22 16 fill/16px 16px 22px/0 0 6px;image-rendering:pixelated}
  section{padding:8px;border:8px solid #0000;border-image:url(${SITE}/assets/ui/kit/card.png) 8 fill}
  h2{font-size:26px;line-height:32px}
  .sum{margin:12px 0 8px}
  b{font:400 16px/16px Silkscreen,monospace}   /* for figures: the 2 and the 5 of Pixelify look alike */
  .sum b{font-size:40px;line-height:44px}
</style>
<main>${projects.map((p) => card(p, sums[p.id])).join("")}
</main>
</html>`;
}
