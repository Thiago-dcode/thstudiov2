import { migrate } from './migrate';
import { rollback } from './rollback';

/** Rollback every migration, then migrate. Throws on failure; never exits the process. */
export async function migrateRefresh(): Promise<void> {
  await rollback(null, { exitProcess: false });
  await migrate({ exitProcess: false });
}
