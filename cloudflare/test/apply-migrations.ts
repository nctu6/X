import { applyD1Migrations } from "cloudflare:test";
import { env } from "cloudflare:workers";

const migrations = Reflect.get(env, "TEST_MIGRATIONS") as Parameters<typeof applyD1Migrations>[1];
await applyD1Migrations(env.DB, migrations);
