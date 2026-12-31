// The words of a concept picture: the frame round every prompt, and the part families it promises or leaves out by what the inventory holds.
import type { PictureFamilies, PictureFamily } from "@brickineer/engine/kit.ts";

const NOTABLE = /power functions|wheel|tread|sprocket|turntable/i;

// Common Technic part families.
const FAMILIES: readonly PictureFamily[] = [
  ["curved liftarms", /liftarm.*\b(curved|arc|circular)\b/i],
  ["bent liftarms", /liftarm.*\b(bent|ellipse)\b/i],
  ["Technic panels", /technic.*\bpanel\b/i],
  ["pneumatic cylinders and hoses", /pneumatic/i],
  ["linear actuators", /linear actuator/i],
];
// The families that only the covers of a model with a body need.
const BODY_FAMILIES: readonly PictureFamily[] = [
  ["tiles", /^tile\b/i],
  ["slopes", /^(technic )?slope\b|^brick\b.*\bsloped\b/i],
  ["transparent parts", /\btrans\b/i, "color"],
];

export const PICTURE_FAMILIES: PictureFamilies = { notable: NOTABLE, frame: FAMILIES, body: BODY_FAMILIES };

// The frame every user prompt is wrapped in, so the picture shows a model the inventory can build: an open frame, or with `body` a covered model that promises no family of `lacking`. The prompt carries the size.
export const FRAME = (idea: string, notable: readonly string[], lacking: readonly string[], body: boolean): string => {
  const has = (family: string): boolean => !lacking.includes(family);
  const covers = has("Technic panels") ? ["panels"] : ["bricks and plates", ...["tiles", "slopes"].filter(has)];
  const details = has("tiles") && has("transparent parts") ? "a cab, a grille or lamps" : "a cab";
  const finished = has("Technic panels")
    ? "A finished model such as an official LEGO Technic set: smooth covers in one body colour give it a clear shape, the frame is in a second colour, and one accent colour marks what moves or lifts. Pins and Technic holes show where the covers are fastened."
    : `A finished model with a closed body: its walls and decks are built of ordinary studded LEGO bricks and plates in one body colour, with the seams between them and rows of round studs on top in plain view, and shaped by ${has("slopes") ? "steps and slopes" : "steps, without a slanted or curved face"}. The frame is in a second colour, and one accent colour marks what moves or lifts. Pins and Technic holes show where the body is fastened to the frame.`;
  return [
    "A photograph of a real LEGO Technic model standing on a wooden table at home, soft daylight, the whole model in view.",
    `It is built only from LEGO Technic ${["beams", "liftarms", ...(body ? covers : []), "pins", "axles", "gears"].join(", ")} and the notable parts listed below; no stickers, no minifigures, no chrome, no custom or non-LEGO parts, no System bricks with printed details.`,
    body
      ? finished
      : "A simple model that a parent and a child build together: an open frame of beams with visible Technic holes, pins, axles and gears, little decoration.",
    ...(lacking.length === 0 ? [] : [`None of these are on hand, so none appear: ${lacking.join(", ")}.`]),
    ...(has("curved liftarms") ? [] : ["No beam is curved; a round shape such as a rim or ring is a polygon of straight beams."]),
    ...(body && !has("transparent parts") ? ["No part anywhere is clear or see-through: a window is an open gap, and a lamp, if there is one, is a plain opaque part in the accent colour."] : []),
    body
      ? `Motors, battery boxes and gears sit inside or behind the ${has("Technic panels") ? "covers" : "walls"}, the receiver looks out, and each mechanism shows where it works. The details that tell the machine are there, such as ${details}.`
      : "No lights, cab interiors or engine replicas; every movement comes from gears, liftarm linkages or the Power Functions motors, whose grey motors, battery boxes and receiver stay visible.",
    `Notable parts available: ${notable.join("; ")}.`,
    `The model: ${idea}`,
  ].join("\n");
};
