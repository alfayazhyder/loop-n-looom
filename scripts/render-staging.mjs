import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const backend = fileURLToPath(new URL("../backend/", import.meta.url));
const frontend = fileURLToPath(new URL("../frontend/", import.meta.url));
const require = createRequire(new URL("../backend/package.json", import.meta.url));
const { Client } = require("pg");
const bcrypt = require("bcryptjs");
const env = process.env;
if (env.APP_STAGE !== "staging" || !env.RENDER_EXTERNAL_URL?.startsWith("https://") || !env.DATABASE_URL) {
  throw new Error("A dedicated Render staging database and HTTPS service are required.");
}
const db = new Client({ connectionString: env.DATABASE_URL });
async function seedAccount(email, role, password) {
  if (!password || password.length < 24 || password.length > 72) throw new Error("Check generated staging passwords.");
  const hash = await bcrypt.hash(password, 12);
  await db.query(`INSERT INTO users(id,email,"passwordHash",role,"emailVerifiedAt","updatedAt")
    VALUES($1,$2,$3,$4,now(),now()) ON CONFLICT(email) DO NOTHING`, [randomUUID(), email, hash, role]);
  const { rows } = await db.query('SELECT id,role FROM users WHERE email=$1', [email]);
  if (rows[0]?.role !== role) throw new Error("Staging identity conflict.");
  return rows[0].id;
}
let shopper;
await db.connect();
try {
  await db.query("BEGIN");
  await seedAccount("admin@example.invalid", "ADMIN", env.STAGING_ADMIN_PASSWORD);
  shopper = await seedAccount("shopper@example.invalid", "CUSTOMER", env.STAGING_SHOPPER_PASSWORD);
  await db.query(`INSERT INTO categories(id,"nameEn",slug,"updatedAt") VALUES($1,'Preview flowers','flowers',now())
    ON CONFLICT(slug) DO NOTHING`, [randomUUID()]);
  await db.query("COMMIT");
} finally {
  await db.end();
}
delete env.STAGING_ADMIN_PASSWORD;
delete env.STAGING_SHOPPER_PASSWORD;
const previewSignup = env.EMAIL_MODE === "smtp" ? "false" : "true";
const api = spawn(process.execPath, ["dist/server.js"], {
  cwd: backend, stdio: "inherit",
  env: { ...env, PREVIEW_SIGNUP: previewSignup, NODE_ENV: "production", PORT: "5092", BIND_HOST: "127.0.0.1",
    FRONTEND_URL: new URL(env.RENDER_EXTERNAL_URL).origin, STRIPE_TEST_CUSTOMER_ID: shopper },
});
const web = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0", "-p", env.PORT || "10000"], {
  cwd: frontend, stdio: "inherit",
  env: { PATH: env.PATH, PREVIEW_SIGNUP: previewSignup, NODE_ENV: "production", BACKEND_INTERNAL_URL: env.BACKEND_INTERNAL_URL },
});
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  process.exitCode = code;
  for (const child of [api, web]) child.kill("SIGTERM");
}
for (const child of [api, web]) {
  child.once("exit", () => stop(1));
  child.once("error", () => stop(1));
}
process.on("SIGTERM", () => stop(0));
process.on("SIGINT", () => stop(0));
