import { moduleGenerator } from './actions/module';
import { repoGenerator } from './actions/repo';
import { typesGenerator } from './actions/types';
import { registerGenerator } from './core/registry';

export { defineGen, entityFor, loadConfig, resolveConfig, resolveEntity } from './core/config';
export type { EntitySpec, GenConfig, GenFlags, RepoImports, ResolvedEntity, ResolvedGenConfig, TypesImports } from './core/config';
export { introspectTables } from './core/introspect';
export type { RawQuery } from './core/introspect';
export { getGenerator, getGenerators, registerGenerator } from './core/registry';
export { runGen } from './core/run';
export type { GenDeps, RunGenInput, RunGenResult } from './core/run';
export { applyWrites, planWrites, readTextFile } from './core/write';
export type { PlannedWrite, WriteStatus } from './core/write';
export type * from './core/types';

// Registration order is the order `gen:all` runs the actions in.
registerGenerator(typesGenerator);
registerGenerator(repoGenerator);
registerGenerator(moduleGenerator);
