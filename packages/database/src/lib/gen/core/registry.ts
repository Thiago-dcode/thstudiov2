import type { Generator } from './types';

const generators = new Map<string, Generator>();

/** A new `gen:<name>` action is one `Generator` plus one call here. */
export const registerGenerator = (generator: Generator): void => {
  const existing = generators.get(generator.name);
  if (existing && existing !== generator) throw new Error(`Generator "${generator.name}" is already registered.`);
  generators.set(generator.name, generator);
};

/** In registration order, which is also the order `gen:all` runs them in. */
export const getGenerators = (): Generator[] => [...generators.values()];

export const getGenerator = (name: string): Generator => {
  const generator = generators.get(name);
  if (!generator) throw new Error(`Unknown gen action "${name}". Known: ${[...generators.keys()].join(', ')}`);
  return generator;
};
