/* ============================================================
   YARD / NOTES — what is written on things out on the lake: the
   notes in the floating bottles (one per bottle in layout.ts,
   same order) and the two islet landmarks. Flavour only.
   ============================================================ */

export interface Note {
  /** Who it is from. */
  from: string;
  text: string;
}

export const BOTTLE_NOTES: Note[] = [
  { from: "Bob", text: "To whoever finds this: the couch is taken. It has been taken since Tuesday. I am not saying which Tuesday." },
  { from: "Amelia", text: "I threw this to see how far it would go. Not far. If Gojo asks, it cleared the lake." },
  { from: "Drod", text: "Chess puzzle. White to move, mate in two. I have not included the board. Good luck." },
  { from: "DJ", text: "Formal noise complaint: the lake is too quiet. The hi-hats can hear themselves think and they do not like it." },
  { from: "Alex", text: "If you are reading this, no cable bit you on the way out of the studio. That is rarer than you would think." },
  { from: "Dino", text: "Day 1 on the island. No pigeons. Suspicious. Day 2. One pigeon. Somehow more suspicious." },
  { from: "Gojo", text: "Throughout heaven and earth, I alone am the strongest swimmer. I did not swim out here. I threw the bottle." },
  { from: "Mimi and Batman", text: "One muddy paw print. Under it, a long scratch through the word \"fetch\". The cat had notes." },
];

export const CASTAWAY_SIGN: Note = {
  from: "Castaway Key",
  text: "Population: 1 tent. Whoever keeps turning the sundial, please stop. Some of us are trying to sleep. Signed, the Moon Eel.",
};

export const OLD_STONES: Note = {
  from: "The Old Stones",
  text: "Carved very small on the plinth: \"Here stood the first button that said DO NOT PRESS. Somebody pressed it.\"",
};
