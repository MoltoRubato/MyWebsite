/* ============================================================
   TYPING — how a line appears in the dialogue, letter by letter:
   paced like speech, it lingers on full stops and commas and
   hurries over spaces. The box types by it (dialogue.ts) and the
   speaker babbles by it (babble.ts), so the two keep together.
   ============================================================ */

/* ---- pacing (seconds) ---- */
const CHAR_S = 1 / 46; // a plain letter
const SPACE_S = CHAR_S * 0.55; // spaces hurry
const COMMA_S = 0.14; // , ; :
const STOP_S = 0.27; // . ! ? …
const DOT_S = 0.09; // a dot inside "..."
const DASH_S = 0.17; // — –

/** The line in the pieces it appears in. {ENTER} is one: it must never be seen half-typed as raw braces. */
export function lineUnits(line: string): string[] {
  return line.split(/(\{ENTER\})/).flatMap((p) => (p === "{ENTER}" ? [p] : Array.from(p)));
}

/** Pause after `c` before the next unit `n` appears. */
export function pauseAfter(c: string, n: string | undefined): number {
  if (n === undefined) return 0;
  if (c === " ") return SPACE_S;
  if (c === "." && n === ".") return DOT_S;
  if (".!?…".includes(c)) return n === " " ? STOP_S : CHAR_S;
  if (",;:".includes(c)) return n === " " ? COMMA_S : CHAR_S;
  if (c === "—" || c === "–") return DASH_S;
  return CHAR_S;
}

/** When each unit of a line appears, for a line that waits `lead` seconds first. */
export function unitTimes(units: readonly string[], lead: number): number[] {
  let at = lead;
  return units.map((c, i) => {
    const now = at;
    at += pauseAfter(c, units[i + 1]);
    return now;
  });
}
