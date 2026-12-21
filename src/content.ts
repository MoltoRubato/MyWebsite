/* ============================================================
   CONTENT — portfolio data + character dialogue.
   Edit text freely; structure is read by the rest of the app.
   ============================================================ */
import type { Content } from "./core/types";
import { asset } from "./asset";

/**
 * Where each project lives: the one place to change an address. `play` is the main button of its card,
 * `source` the Source button beside it. `planned` is an address that is not live yet: the site never
 * links to it, and a card with no `play` shows its button switched off ("Soon"). When it goes live,
 * rename `planned` to `play`. Leave `source` out until the repo is public.
 */
type Links = { play?: string; planned?: string; source?: string };
export const PROJECT_LINKS: Record<"golph" | "huss" | "lyriks" | "site", Links> = {
  golph: { planned: "https://golph.ryanhuang.work" },
  huss: { planned: "https://huss.ryanhuang.work" },
  lyriks: { play: "https://github.com/MoltoRubato/Lyriks/releases/latest", planned: "https://moltorubato.github.io/Lyriks/",
    source: "https://github.com/MoltoRubato/Lyriks" },
  site: { source: "https://github.com/MoltoRubato/MyWebsite" },
};

export const CONTENT: Content = {
  owner: {
    name: "Kerui (Ryan) Huang",
    email: "ryanhuang1234567890@gmail.com",
    phone: "0481971130",
    phoneIntl: "+61481971130",
    phoneDisplay: "0481 971 130",
    linkedin: "https://www.linkedin.com/in/kerui-huang/",
    instagram: "https://www.instagram.com/itsryianx/",
    github: "https://github.com/MoltoRubato",
    resume: asset("assets/Ryan_Huang_Resume.pdf"),
  },

  // ---- Header panels ----
  about: {
    kicker: "About",
    name: "Kerui (Ryan) Huang",
    role: "Forward Deployed Engineer @ Lyra",
    location: "Melbourne, Australia",
    photo: asset("assets/photo/ryan.jpg"),
    lead: "Turning ambiguous problems into shipped products.",
    bio: "I'm a Forward Deployed Engineer at Lyra, based in Melbourne. I study Computing and Software Systems at the University of Melbourne alongside a Diploma in Languages in German, graduating with First Class Honours. I build across the stack, from AI platforms to fintech tooling.",
    facts: [
      { label: "Education", value: "University of Melbourne. Bachelor majoring in Computing &amp; Software Systems, with a Diploma in Languages (German). First Class Honours (H1)." },
      { label: "Languages", value: "English, Mandarin, German" },
      { label: "Leadership", value: "Events Director, UniMelb Game Makers" },
    ],
    skills: ["Python", "Java", "C", "SQL", "JavaScript", "C#", "React", "Node.js", "PostgreSQL", "LangChain", "LangGraph", "RAG", "Git", "Figma"],
  },
  experience: {
    kicker: "Experience",
    title: "Where I've worked",
    items: [
      { company: "CTGT", role: "Software Engineer", logo: asset("assets/logos/ctgt.jpeg"), period: "Jun 2026 – Present", accent: "#34363d",
        p: "Building deterministic AI governance for highly regulated industries." },
      { company: "Inherity", role: "Software Engineer", logo: asset("assets/logos/inherity.jpeg"), period: "Apr 2026 – Jun 2026", accent: "#3aa88f",
        p: "Built a secure document parser for a fintech platform, automating document extraction and verification to support faster approvals and early access to funds." },
      { company: "Lyra", role: "Forward Deployed Engineer", logo: asset("assets/logos/lyra.jpeg"), period: "Feb 2026 – Present", accent: "#6c5ce7",
        p: "Founding engineer for Silicon Valley startups." },
      { company: "CSIRO", role: "Software Engineer", logo: asset("assets/logos/csiro.jpeg"), period: "Jan 2026 – Mar 2026", accent: "#00a9ce",
        p: "Built an AI-powered climate projection platform." },
      { company: "Deloitte", role: "Software Engineer", logo: asset("assets/logos/deloitte.jpeg"), period: "Nov 2025 – Dec 2025", accent: "#86bc25",
        p: "Digital Workplace (DWP) team." },
      { company: "FSR Smart Consulting", role: "Software Engineer", logo: asset("assets/logos/fsr.jpeg"), period: "Jun 2025 – Nov 2025", accent: "#4a7dd4",
        p: "AI and deepfake detection software." },
    ],
  },
  projects: {
    kicker: "Projects",
    title: "What I've built",
    // Every address is in PROJECT_LINKS above. With no items the window shows `empty` and the dog on guard (header.ts).
    // A card's picture is assets/projects/<id>.webp at 640x400: drop a new file there to replace it.
    empty: "New projects are on the way.",
    items: [
      { id: "golph", h: "Golph", needs: "Browser, phone optional", accent: "#64b63b",
        p: "3D golf in your browser. Three courses. Your phone can be the club.",
        shot: asset("assets/projects/golph.webp"), shotAlt: "A flag on a green at the end of a mown fairway",
        link: PROJECT_LINKS.golph.play, source: PROJECT_LINKS.golph.source },
      { id: "huss", h: "HUSS HUSS HUSS", needs: "Webcam or keyboard", accent: "#cb2a2a",
        p: "Boxing against a 3D boxer. Your webcam reads your punches, blocks and dodges.",
        shot: asset("assets/projects/huss.webp"), shotAlt: "An empty boxing ring under the lights",
        link: PROJECT_LINKS.huss.play, source: PROJECT_LINKS.huss.source },
      { id: "lyriks", h: "Lyriks", needs: "macOS + Windows", accent: "#21a78c", cta: "Get Lyriks", icon: "ext",
        p: "Live lyrics that follow supported music players in a click-through desktop overlay.",
        shot: asset("assets/projects/lyriks.webp"), shotAlt: "Lyric lines, the current one in mint, over a code editor",
        link: PROJECT_LINKS.lyriks.play, source: PROJECT_LINKS.lyriks.source },
      { id: "site", h: "ryanhuang.work", needs: "Any browser", accent: "#c78c59", here: true,
        p: "This site. A pixel-art world in TypeScript, with its own UI kit and no framework.",
        shot: asset("assets/projects/site.webp"), shotAlt: "The lounge of this site, with its characters and furniture",
        source: PROJECT_LINKS.site.source },
    ],
  },
  contact: {
    kicker: "Contact",
    title: "Let's talk",
    lead: "Collaborations, opportunities, or just to say hi.",
  },

  // ---- Characters ----
  // room: where each lives. portrait + sprite filenames match assets folders.
  // opens   = header tab a character can pull up ("about"/"experience"/"projects"/"contact").
  // openFocus = the projects row to call when "projects" opens (a ProjectItem id).
  // openLabel/actLabel/noLabel = funny choice-button text (game.ts builds the menu).
  characters: {
    Drod: {
      name: "Drod", room: "game", color: "#caa23a",
      opens: "projects", openLabel: "See what he shipped",
      actLabel: "Play a game", noLabel: "Maybe later",
      lines: [
        "Ah, another brave soul sent here to be 'humbled.' Apparently that's my entire purpose.",
        "Fun fact: I'm not real. Some guy coded me up over a weekend. I try not to dwell on it.",
        "Anyway. Face me at the board, or go look at the stuff he actually shipped. One of them turns your phone into a golf club. Show-off.",
      ],
      // Session memory — first match wins, shown once per visit.
      reactions: [
        { flag: "pokerBigWin", lines: ["Word from the card room is you went on a HEATER. The chips are fake, but the dealer's tears? Real."] },
        { flag: "pokerBusted", lines: ["Heard you went bust at the card table. Hey, house money. The house is still laughing though."] },
        { flag: "pressedButton", lines: ["You pressed the big red button, didn't you. Don't bother denying it — I read the logs. Every. Single. Visitor."] },
        { when: (c) => c.num("chessWins") > 0, lines: ["Oh. You're back. About last game — I LET you win. That's my story, Ryan's already heard it, and we're both pretending to believe it."] },
        { when: (c) => c.num("chessLosses") > 0, lines: ["Back for revenge? Adorable. Last time ended in checkmate; this time let's aim for 'respectably close.'"] },
      ],
    },
    Alex: {
      name: "Alex", room: "music", color: "#5fb0c9",
      actLabel: "Tap out a beat", noLabel: "Just vibing",
      lines: [
        "Ayy, you found the studio! Watch the cables, a couple of 'em bite.",
        "The owner? Oh, he basically haunts this room. Pops in for a 'quick break,' leaves at 4am. Every time.",
        "Anyway, enough about the ghost who pays rent. Hop on the booth and let's hear you.",
      ],
      reactions: [
        { when: (c) => c.num("pianoNotes") >= 50, lines: ["I heard you on the piano earlier. {pianoNotes} notes! The owner plays it nightly and calls it 'lo-fi research.' Yours was better. Don't tell him."] },
      ],
    },
    DJ: {
      name: "DJ", room: "music", color: "#b07acb",
      actLabel: "Hop on the pad", noLabel: "Just vibing",
      lines: [
        "Shh. Oh, false alarm, you're cool. Thought you were here about the noise complaint.",
        "Every track in this place got hand-picked by you-know-who. Man has VERY strong opinions about hi-hats.",
        "Enough chitchat. Get on the decks and cook something. I totally won't judge. (I'm judging.)",
      ],
      reactions: [
        { when: (c) => c.trackName !== null, lines: ["Ohhh, '{track}'? Good ears. The owner claims he 'curated' that one. He found it at 3am and got emotional, but sure — curated."] },
        { when: (c) => c.num("beatsDownloaded") > 0, lines: ["Wait, you DOWNLOADED your beat? Respect. The owner's never shipped one of his. It's 'in post.' It's been 'in post' for a year."] },
      ],
    },
    Bob: {
      name: "Bob", room: "lounge", color: "#d98a5a",
      opens: "experience", openLabel: "Show me the rundown", noLabel: "Nah, just resting",
      lines: [
        "Sit, sit. This couch has held fancier people than me, but it'll cope.",
        "Asking about the owner, huh? I've watched a lotta folks pass through this lounge.",
        "That Ryan's worked more places than I've taken naps, and buddy, I nap competitively. Want the rundown?",
      ],
      reactions: [
        { when: (c) => c.has("room_gym") && c.has("room_game") && c.has("room_music"), lines: ["Full lap of the place already? Most folks nap on this couch first. You hustle harder than the owner — don't tell him I said that."] },
      ],
    },
    Dino: {
      name: "Dino", room: "lounge", color: "#69b06a",
      opens: "about", openLabel: "Show me his file", noLabel: "I'll keep snooping",
      lines: [
        "Oh! A real-life person. We mostly get pigeons in here, so honestly this is big.",
        "Word is some guy named 'Ryan' owns this whole place. Never seen him. Little bit sus, if you ask me.",
        "I'm nosy though, so I looked him up. Wanna see what kind of person builds a dinosaur his own lounge?",
      ],
      reactions: [
        { flag: "guestbookSigned", lines: ["You signed the guestbook!! I read it every night before bed. ...Don't make it weird that I just told you that."] },
      ],
    },
    Girl: {
      name: "Amelia", room: "gym", color: "#e58aa6",
      opens: "contact", openLabel: "Grab his contact",
      actLabel: "Re-rack the weights", noLabel: "Just stretching",
      lines: [
        "Spotter's here! Drop the bar on your face and I'll gasp real convincing-like.",
        "Lemme guess: you're after the guy whose name's plastered all over this building?",
        "I'm not his secretary, but his contact's just sorta lying around over here. Don't make it weird.",
      ],
      reactions: [
        { flag: "rackPar", lines: ["Minimum-move re-rack. I told Gojo. He did the 'hm' thing. That's his highest honor."] },
        { when: (c) => c.has("pet_Mimi") && c.has("pet_Batman"), lines: ["Heard you've been petting everything that moves in the lounge. Mimi rates you. Batman is 'reserving judgment,' which is cat for obsessed."] },
      ],
    },
    Gojo: {
      name: "Gojo", room: "gym", color: "#7aa0e5",
      opens: "projects", openLabel: "Show me the webcam one", openFocus: "huss", openIcon: "hammer",
      actLabel: "Hit the bag", noLabel: "Just stretching",
      lines: [
        "Throughout heaven and earth, I alone am the strongest… spotter in this gym, anyway.",
        "You wondering if the owner actually does stuff, or just hires cool guys to stand around? Valid question.",
        "He's building a boxing game where your webcam reads your punches, blocks and dodges. No bag, no gloves. So pick: hit this bag, or go see that one.",
      ],
      reactions: [
        { when: (c) => c.num("gymBest") > 0, lines: ["{gymBest} points on the bag. Not bad. For reference, the owner once pulled a muscle reaching for his mouse, so the bar here is underground."] },
      ],
    },
  },

  // Jukebox tracks — lo-fi pack. Playing one sets the whole site's background
  // music (keeps going after the jukebox window closes). Order is a loose
  // "day into night" vibe arc, ending on the chiptune cuts.
  tracks: [
    { name: "Coffee", file: asset("assets/audio/Coffee.mp3") },
    { name: "Cozy", file: asset("assets/audio/Cozy.mp3") },
    { name: "Chill", file: asset("assets/audio/Chill.mp3") },
    { name: "Rainy", file: asset("assets/audio/Rainy.mp3") },
    { name: "Cabin", file: asset("assets/audio/Cabin.mp3") },
    { name: "Garden", file: asset("assets/audio/Garden.mp3") },
    { name: "Stroll", file: asset("assets/audio/Stroll.mp3") },
    { name: "Drive", file: asset("assets/audio/Drive.mp3") },
    { name: "Sunset", file: asset("assets/audio/Sunset.mp3") },
    { name: "Night", file: asset("assets/audio/Night.mp3") },
    { name: "Midnight", file: asset("assets/audio/Midnight.mp3") },
    { name: "Serenity", file: asset("assets/audio/Serenity.mp3") },
    { name: "Zen", file: asset("assets/audio/Zen.mp3") },
    { name: "Ambience", file: asset("assets/audio/Ambience.mp3") },
    { name: "Underwater", file: asset("assets/audio/Underwater.mp3") },
    { name: "Vibe", file: asset("assets/audio/Vibe.mp3") },
    { name: "Pixel", file: asset("assets/audio/Pixel.mp3") },
    { name: "Chiptune", file: asset("assets/audio/Chiptune.mp3") },
  ],
};
