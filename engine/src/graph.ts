// Walks over the links between things, such as parts by their connections and bodies by their joints.

// What each thing is linked to, in the order of the links.
export function neighbours<T>(links: Iterable<readonly [T, T]>): (x: T) => T[] {
  const of = new Map<T, T[]>();
  for (const [a, b] of links) for (const [x, y] of [[a, b], [b, a]]) {
    const known = of.get(x);
    if (known) known.push(y);
    else of.set(x, [y]);
  }
  return (x) => of.get(x) ?? [];
}

// All that is reached from these, one step after another, through those that pass.
export function reached<T>(from: T[], next: (x: T) => T[], passes: (x: T) => boolean = () => true): T[] {
  const out = new Set(from);
  for (const b of out) for (const x of next(b)) if (passes(x)) out.add(x);
  return [...out];
}
