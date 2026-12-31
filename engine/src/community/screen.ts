// Screens the text a shared model carries for personal data: email addresses, phone numbers, street addresses and common first names.

export type PersonalKind = "email" | "phone" | "address" | "name";

export interface PersonalData {
  where: string; // "id", "note", "title", "description", "functions", "step 12", "model.ts line 40", "source.mpd line 4" or "author"
  kind: PersonalKind;
  text: string; // the match
}

// Common first names of children in German-speaking countries and English-speaking ones. Names that are also common English or German words are left out.
const FIRST_NAMES = new Set([
  "Alexander", "Alina", "Amelia", "Amelie", "Anna", "Ava", "Benjamin", "Charlotte", "Clara", "Daniel", "David", "Elena", "Elias", "Elijah", "Ella", "Emil", "Emilia",
  "Emily", "Emma", "Ethan", "Felix", "Finn", "Gabriel", "Hanna", "Hannah", "Harry", "Isabella", "Jakob", "James", "Jan", "Jana", "Jonas", "Jonathan", "Julia",
  "Julian", "Laura", "Lara", "Lea", "Leah", "Leon", "Leonie", "Levin", "Liam", "Lina", "Linus", "Livia", "Lucas", "Luca", "Lukas", "Luis", "Lena", "Leni",
  "Mara", "Marie", "Matteo", "Mattia", "Maximilian", "Mia", "Milan", "Mila", "Moritz", "Nico", "Niklas", "Noah", "Nora", "Oliver", "Olivia", "Oscar", "Paul",
  "Paula", "Raphael", "Robin", "Samuel", "Sara", "Sarah", "Simon", "Sofia", "Sophia", "Sophie", "Theo", "Tim", "Timo", "Valentin", "Valentina", "William", "Yannick",
  "Zoe", "Andrea", "Andreas", "Claudia", "Christian", "Daniela", "Martin", "Michael", "Nicole", "Peter", "Sandra", "Stefan", "Thomas", "Barbara", "Markus",
].map((name) => name.toLowerCase()));

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE = /(?:\+|\b00)[1-9](?:[\s/-]?\d){7,13}\b|\b0[1-9]\d(?:[\s/-]?\d){7}\b/g;
const ADDRESS = /\b[A-ZÄÖÜ][a-zäöüß]+(?:strasse|straße|str\.|gasse|weg|platz|allee|rain|ring)\s+\d+[a-z]?\b|\b\d{1,5}\s+[A-Z][a-z]+(?:\s[A-Z][a-z]+)?\s(?:Street|St\.|Road|Rd\.|Avenue|Ave\.|Lane|Drive|Way|Close|Court)\b/g;
const WORD = /\p{Lu}\p{Ll}+|\p{Lu}+(?!\p{Ll})|\p{Ll}+/gu; // "emmaKran" is two words

// A listed first name in any case, also with the "s" of a German possessive ("Emmas"). An apostrophe already ends the word before the "s".
function isFirstName(word: string): boolean {
  const name = word.toLowerCase();
  return FIRST_NAMES.has(name) || (name.endsWith("s") && FIRST_NAMES.has(name.slice(0, -1)));
}

// Every email address, phone number, street address and listed first name in `text`. A name inside an email address is reported with the address alone.
export function screenText(where: string, text: string): PersonalData[] {
  const found: PersonalData[] = [];
  for (const [kind, re] of [["email", EMAIL], ["phone", PHONE], ["address", ADDRESS]] as const) {
    for (const m of text.matchAll(re)) found.push({ where, kind, text: m[0] });
  }
  for (const m of text.replace(EMAIL, " ").matchAll(WORD)) if (isFirstName(m[0])) found.push({ where, kind: "name", text: m[0] });
  return found;
}

// What to say beside the warnings of a screening: null where there are some.
export const screeningNote = (warnings: PersonalData[]): string | null =>
  (warnings.length > 0 ? null : "No warnings, but of names the check knows common first names only: look for the names of your own family yourself.");

export interface ScreenInput {
  id: string; // the folder's name, the model's address in the library
  note: string; // what changed in a new version
  title: string;
  description: string;
  functions: string[];
  stepText: string[];
  source: string; // model.ts
  importedSource: string; // an imported model's source.mpd
  author: string;
}

// The personal data in the author of a model, or in a line that credits one. The author is a display name, flagged only when it looks like a first name and a surname.
export function screenAuthor(author: string): PersonalData[] {
  const full = /(\p{Lu}\p{Ll}+)\s+\p{Lu}\p{Ll}+/u.exec(author);
  const name: PersonalData[] = full !== null && isFirstName(full[1]) ? [{ where: "author", kind: "name", text: full[0] }] : [];
  return [...name, ...screenText("author", author).filter((f) => f.kind !== "name")];
}

// A line of an LDraw file that holds text: a comment or a meta command, but none of LDCad's, which carry coordinates.
const LDRAW_TEXT = /^\s*0\b(?!\s*!LDCAD\b)/i;

// The personal data in a shared model's text.
export function screenModel(input: ScreenInput): PersonalData[] {
  return [
    ...screenText("id", input.id),
    ...screenText("note", input.note),
    ...screenText("title", input.title),
    ...screenText("description", input.description),
    ...input.functions.flatMap((f) => screenText("functions", f)),
    ...input.stepText.flatMap((t, i) => screenText(`step ${i + 1}`, t)),
    ...input.source.split("\n").flatMap((line, i) => screenText(`model.ts line ${i + 1}`, line)),
    ...input.importedSource.split("\n").flatMap((line, i) => (LDRAW_TEXT.test(line) ? screenText(`source.mpd line ${i + 1}`, line) : [])),
    ...screenAuthor(input.author),
  ];
}
