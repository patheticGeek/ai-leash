import {
  adjectives,
  animals,
  uniqueNamesGenerator,
} from "unique-names-generator";

// A ready-made name for a new worktree's branch ("brave-otter"), so making
// one doesn't stop on naming it. Skips names already taken by a branch;
// after a few clashes a number is added instead.
export function randomBranchName(taken: Iterable<string>): string {
  const used = new Set(taken);
  const make = () =>
    uniqueNamesGenerator({
      dictionaries: [adjectives, animals],
      separator: "-",
      style: "lowerCase",
      length: 2,
    });
  for (let i = 0; i < 10; i++) {
    const name = make();
    if (!used.has(name)) return name;
  }
  const base = make();
  let n = 2;
  while (used.has(`${base}-${n}`)) n++;
  return `${base}-${n}`;
}
