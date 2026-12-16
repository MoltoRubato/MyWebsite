import { describe, expect, it } from "vitest";
import { asset, assetAt } from "./asset";
import { tagAssets } from "../scripts/asset-list.mjs";

// (assets.ts tags the paths it lists in the one place it loads them)
const SOURCES = import.meta.glob<string>(["./**/*.ts", "!./**/*.test.ts", "!./asset.ts", "!./assets.ts"], { eager: true, query: "?raw", import: "default" });
const TAG = /^assets\/pets\/dog\.png\?v=[0-9a-f]{8}$/;

describe("asset addresses", () => {
  it("carry a hash of the file's content", () => {
    expect(asset("assets/pets/dog.png")).toMatch(TAG);
    expect(asset("assets/pets/dog.png")).not.toBe(asset("assets/pets/cat.png").replace("cat", "dog"));
    expect(asset("assets/pets/unicorn.png")).toBe("assets/pets/unicorn.png");
  });

  it("are the same however the page asks: from code, css, index.html or a three.js loader", () => {
    const want = asset("assets/pets/dog.png");
    expect(tagAssets(`url("/assets/pets/dog.png")`)).toBe(`url("/${want}")`);
    expect(tagAssets(`<link href="assets/pets/dog.png" as="image">`)).toBe(`<link href="${want}" as="image">`);
    expect(assetAt("http://x/assets/pets/dog.png")).toBe("http://x/" + want);
    expect(assetAt(want)).toBe(want);
    expect(assetAt("data:image/png;base64,assets/")).toBe("data:image/png;base64,assets/");
  });

  it("leave the share picture's full address alone (other sites keep it)", () => {
    const og = `<meta property="og:image" content="https://ryanhuang.work/assets/og/og.png">`;
    expect(tagAssets(og)).toBe(og);
  });

  it("are used for every path in the code", () => {
    const loose: string[] = [];
    for (const [file, text] of Object.entries(SOURCES))
      text.split(/\r?\n/).forEach((line, i) => {
        // (a path in a string, not in a comment: a quote opens it, or a css url( or an attribute in a template)
        for (const m of line.matchAll(/(.{0,7})(["'`(])\/?assets\/(?!engine\/)/g))
          if (!/\basset\($/.test(m[1] + (m[2] === "(" ? "(" : "")) && !/^\s*(\/\/|\*|\/\*)/.test(line) && !/\/\/[^"'`]*$/.test(line.slice(0, m.index! + m[0].length)) && !/\/\*\*? /.test(line.slice(0, m.index! + m[0].length)))
            loose.push(`${file}:${i + 1} ${line.trim().slice(0, 100)}`);
      });
    expect(loose).toEqual([]);
  });
});
