import type { MatchBlueprint } from "./types.js";

export const FIRST_NAMES = [
  "Nova",
  "Rex",
  "Sable",
  "Ivy",
  "Mako",
  "Juno",
  "Axel",
  "Kora",
  "Bishop",
  "Vega",
  "Riot",
  "Nyx",
  "Drake",
  "Lumen",
  "Tala",
  "Brick",
  "Ember",
  "Rune",
  "Rook",
  "Mira",
  "Blitz",
  "Onyx",
  "Halo",
  "Cipher"
];

export const LAST_NAMES = [
  "Vargas",
  "Stone",
  "Mercer",
  "Vale",
  "Cross",
  "Rooke",
  "Santoro",
  "Dawes",
  "Hale",
  "Quill",
  "Wren",
  "Frost",
  "Kane",
  "Sloan",
  "Bexley",
  "Noor",
  "Marrow",
  "Knox"
];

export const EPITHETS = [
  "the Red Shift",
  "the Last Bell",
  "of Neon Hollow",
  "the Bone Weather",
  "the Home Stretch",
  "the Deep Cut",
  "the Brass Smile",
  "the Static Crown",
  "the Floodlight",
  "the Night Engine"
];

export const HOMETOWNS = [
  "Dustfall",
  "Port Meridian",
  "Rattle City",
  "Cinder Keys",
  "Ghost Orchard",
  "North Quarry",
  "Sunline Flats",
  "Halcyon Pier",
  "Iron Prairie",
  "Marrow Bay"
];

export const ARCHETYPES = [
  "arena bruiser",
  "clean technician",
  "reckless sharpshooter",
  "wrestling savant",
  "street legend",
  "relay demon",
  "dodgeball menace",
  "shield artist",
  "monster hunter",
  "showboat captain"
];

export const PERSONALITIES = [
  "stoic",
  "volatile",
  "charismatic",
  "calculating",
  "joyfully feral",
  "ice-cold",
  "uplifting",
  "sly",
  "relentless",
  "superstitious"
];

export const TEMPERAMENTS = [
  "measured",
  "aggressive",
  "gambler",
  "showman",
  "guardian",
  "chaotic",
  "predator",
  "playmaker"
];

export const STYLES = [
  "mma",
  "wrestling",
  "shooting",
  "sword fighting",
  "dirty boxing",
  "parkour",
  "kick specialist",
  "power grappling",
  "counter striking",
  "trickster defense"
];

export const SPORTS = [
  "basketball",
  "soccer",
  "football",
  "hockey",
  "baseball",
  "dodgeball",
  "paintball",
  "sprint relay",
  "high jump"
];

export const WEAPONS = [
  "carbon saber",
  "war hammer",
  "arc spear",
  "smart bow",
  "gauntlet pistols",
  "chain blade",
  "shock baton",
  "meteor mace"
];

export const SHIELDS = [
  "tower shield",
  "buckler",
  "kinetic halo",
  "riot slab",
  "mirror guard",
  "shock mesh",
  "none"
];

export const QUIRKS = [
  "talks to the cameras between rounds",
  "refuses to wear matching gloves",
  "collects broken scoreboards",
  "keeps lucky tape on every weapon",
  "celebrates with a full lap of the arena",
  "writes poems about every rival",
  "has a superstition about thunder",
  "never blinks during introductions",
  "treats every beast like a personal grudge",
  "hands loot to the equipment crew before counting it"
];

export const TRAITS = [
  "clutch closer",
  "crowd favorite",
  "fast starter",
  "late surge",
  "fearless",
  "cold finisher",
  "team glue",
  "trash talk savant",
  "iron lungs",
  "monster calm"
];

export const SIGNATURE_MOVES = [
  "Comet Tackle",
  "Broken Halo Kick",
  "Railgun Elbow",
  "Shiver Step",
  "Gravedigger Clinch",
  "Blackout Serve",
  "Sunburst Volley",
  "Howling Counter",
  "Mercy Breaker",
  "Atlas Whip"
];

export const BOT_COLORS = [
  "#ff7a45",
  "#44d1ff",
  "#ffd166",
  "#73ffa0",
  "#ef476f",
  "#8ec5ff",
  "#f8c291",
  "#9d4edd",
  "#7ae582",
  "#ff99c8"
];

export const BEASTS = [
  "Nightfang Basilisk",
  "Rustback Goliath",
  "Crownjaw Bear",
  "Ash Horn Hydra",
  "Signal Wolf Pack",
  "Glasshide Chimera"
];

export const LOOT_ADJECTIVES = [
  "burnished",
  "crowned",
  "ghost-lit",
  "riverforged",
  "bloodproof",
  "glory-stamped",
  "neon",
  "obsidian",
  "gilded",
  "stormbound"
];

export const LOOT_BASES = [
  "medal",
  "pauldron",
  "visor",
  "anklet",
  "grip wrap",
  "playbook",
  "totem",
  "charm",
  "gauntlet",
  "banner"
];

export const MATCH_BLUEPRINTS: MatchBlueprint[] = [
  {
    kind: "iron-duel",
    label: "Iron Duel",
    category: "combat",
    participantCount: 2,
    teamLayout: [0, 1],
    weight: 24,
    lethalChance: 0.4,
    arenaPool: ["Rust Crown Pit", "The Knife Garden", "Old Rail Yard"],
    ruleLine: "One versus one. Some nights the medics are enough and some nights they are not."
  },
  {
    kind: "team-brawl",
    label: "Team Brawl",
    category: "combat",
    participantCount: 4,
    teamLayout: [0, 0, 1, 1],
    weight: 18,
    lethalChance: 0.28,
    arenaPool: ["Floodlight Hangar", "Mercy Block", "Thunder Court"],
    ruleLine: "Two squads enter, one leaves with the good loot and a better highlight reel."
  },
  {
    kind: "beast-hunt",
    label: "Beast Hunt",
    category: "combat",
    participantCount: 4,
    teamLayout: [0, 0, 0, 1],
    weight: 10,
    lethalChance: 0.55,
    arenaPool: ["The Bone Fence", "Wildglass Reserve", "Grief Valley"],
    ruleLine: "Three hunters track one nightmare. The nightmare gets a vote too.",
    beastSlot: 3
  },
  {
    kind: "streetball",
    label: "Streetball Showdown",
    category: "sport",
    participantCount: 6,
    teamLayout: [0, 0, 0, 1, 1, 1],
    weight: 14,
    lethalChance: 0,
    arenaPool: ["Solar Court", "Concrete Saints Arena", "The Switchback"],
    ruleLine: "First squad to own the pace and the paint takes the win.",
    scoreTarget: 5
  },
  {
    kind: "relay-race",
    label: "Relay Race",
    category: "sport",
    participantCount: 4,
    teamLayout: [0, 0, 1, 1],
    weight: 12,
    lethalChance: 0,
    arenaPool: ["Long Mile Spiral", "Torch Run Loop", "Saffron Speedway"],
    ruleLine: "Pairs sprint for lane control and clean baton handoffs.",
    scoreTarget: 100
  },
  {
    kind: "dodgeball",
    label: "Dodgeball Riot",
    category: "sport",
    participantCount: 6,
    teamLayout: [0, 0, 0, 1, 1, 1],
    weight: 14,
    lethalChance: 0,
    arenaPool: ["Paint Chapel", "Static Gym", "The Velvet Cage"],
    ruleLine: "No permanent harm unless the arena decides to improvise.",
    scoreTarget: 4
  }
];
