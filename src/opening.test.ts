/* The way into the world: which one a visitor gets. */
import { describe, expect, it, vi } from "vitest";
import { pickOpening } from "./opening";

vi.mock("./fx", () => ({ prefersReducedMotion: () => false })); // (it asks a browser)

describe("the way into the world", () => {
  it("is the one that the address asks for", () => {
    expect(pickOpening("?opening=a", false)).toBe("a");
    expect(pickOpening("?opening=b", false)).toBe("b");
  });

  it("is always one of the two, whatever else the address says", () => {
    for (const search of ["", "?opening=", "?opening=c", "?room=gym"]) expect(["a", "b"]).toContain(pickOpening(search, false));
  });

  it("is a plain fade for a visitor who asks for less motion, whatever the address says", () => {
    for (const search of ["", "?opening=a", "?opening=b"]) expect(pickOpening(search, true)).toBe("fade");
  });
});
