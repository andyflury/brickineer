// How the pieces of a model are cut into numbered bags, in the order in which they are built in.
import { SHOP_LIMITS } from "../library/contract.ts";

const [LEAST, USUAL, MOST] = [100, 122, 140]; // pieces a bag has on average

// How many bags `total` pieces take: the usual size or the nearest number whose mean lies between LEAST and MOST, and where there is none smaller bags, never larger ones.
function countOf(total: number): number {
  const [few, many] = [Math.ceil(total / MOST), Math.floor(total / LEAST)];
  return few > many ? few : Math.min(many, Math.max(few, Math.round(total / USUAL)));
}

// The steps at which a bag begins, by the pieces each step adds: the cut of least squares from the mean, and of equal ones the one that begins its bags earlier. Every bag begins at a step with a piece, and no step is split. One bag is one begin, no piece none.
export function bagsOf(sizes: number[]): number[] {
  const steps = sizes.flatMap((size, step) => (size > 0 ? [{ size, step }] : []));
  if (steps.length === 0) return [];
  const upTo = [0];
  for (const { size } of steps) upTo.push(upTo.at(-1)! + size);
  const bags = Math.min(countOf(upTo.at(-1)!), steps.length, SHOP_LIMITS.bags);
  const end = steps.length;
  // With the mean given, the squares of the sizes differ as those of their distances from it do.
  let least = Array.from({ length: end + 1 }, (_, from) => (upTo[end] - upTo[from]) ** 2); // of the steps from here on, in as many bags as counted so far
  const ends: number[][] = []; // by the bags that follow, from 1, and the first step: where the first bag ends
  for (let after = 1; after < bags; after += 1) {
    const [next, cut] = [Array<number>(end + 1).fill(Infinity), Array<number>(end + 1).fill(end)];
    for (let from = 0; from < end - after; from += 1) for (let to = from + 1; to <= end - after; to += 1) {
      const squares = (upTo[to] - upTo[from]) ** 2 + least[to];
      if (squares < next[from]) [next[from], cut[from]] = [squares, to];
    }
    least = next;
    ends.push(cut);
  }
  const starts = [0];
  for (const cut of ends.reverse()) starts.push(cut[starts.at(-1)!]);
  return starts.map((i) => steps[i].step);
}
