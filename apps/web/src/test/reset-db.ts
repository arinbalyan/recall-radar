import { db } from '../db/db';

/** Delete and reopen the local database so each test starts empty. */
export async function resetDb(): Promise<void> {
  await db.delete();
  await db.open();
}
