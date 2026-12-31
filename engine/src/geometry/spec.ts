// The text that `geometry find` and the sketch's `loop` take: arguments, and options written name=value.

export interface Spec {
  words: string[];
  args: string[]; // the words that are no option
  number(text: string, what: string): number;
  option<T>(name: string, read: (text: string, what: string) => T, otherwise: T): T;
}

// Reads a text that begins its refusals with `kind` and takes the options `allowed`, of which center= is centre=.
export function readSpec(spec: string, kind: string, allowed: string[]): Spec {
  const words = spec.trim().split(/\s+/).filter(Boolean);
  const options = new Map<string, string>();
  const args: string[] = [];
  for (const w of words) {
    const eq = w.indexOf("=");
    if (eq > 0) options.set(w.slice(0, eq).replace(/^center$/, "centre"), w.slice(eq + 1));
    else args.push(w);
  }
  for (const key of options.keys()) if (!allowed.includes(key)) throw new Error(`${kind}: unknown option ${key}=`);
  return {
    words, args,
    number(text, what) {
      const n = Number(text);
      if (text === "" || !Number.isFinite(n)) throw new Error(`${kind}: ${what} must be a number, got "${text}"`);
      return n;
    },
    option: (name, read, otherwise) => (options.has(name) ? read(options.get(name)!, `${name}=`) : otherwise),
  };
}
