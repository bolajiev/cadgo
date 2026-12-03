import { migrateBrepProjectsToStore } from "../lib/brep/storage";

const migrated = await migrateBrepProjectsToStore();
console.log(`Migrated ${migrated} B-Rep project${migrated === 1 ? "" : "s"} to PostgreSQL.`);
