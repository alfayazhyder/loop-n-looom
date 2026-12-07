// Start an isolated, disposable shop using the project's actual PostgreSQL schema and apps.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { appendFileSync, copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const backend = join(root, "backend"), frontend = join(root, "frontend");
const requireBackend = createRequire(join(backend, "package.json"));
const origin = "http://127.0.0.1:3092", api = "http://127.0.0.1:5092";
const smoke = process.argv.includes("--smoke");
const password = () => randomBytes(32).toString("hex");
const win = process.platform === "win32";
const clusterUser = "preview_owner", appUser = "preview_app";
const dbName = "loop_n_looom_disposable_preview";
const clusterPassword = password(), appPassword = password(), shopperPassword = password(), adminPassword = password();
const stagingMedia = {};
if (process.env.LOOP_PREVIEW_CLOUDINARY === "1") {
  for (const name of ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]) {
    const value = process.env[name]?.trim();
    if (!value) throw new Error(`Missing staging setting: ${name}`);
    stagingMedia[name] = value;
  }
  if (!/^[A-Za-z0-9_-]+$/.test(stagingMedia.CLOUDINARY_CLOUD_NAME)) throw new Error("Invalid staging cloud name.");
}
const npmCli = process.env.npm_execpath;
const sys = {};
for (const key of Object.keys(process.env)) {
  if (/^(PATH|HOME|USERPROFILE|USERNAME|USERDOMAIN|COMPUTERNAME|HOMEDRIVE|HOMEPATH|LOCALAPPDATA|APPDATA|TMPDIR|TEMP|TMP|SYSTEMROOT|WINDIR|COMSPEC|PATHEXT|LANG|LC_ALL|LD_LIBRARY_PATH|ProgramFiles|ProgramFiles\(x86\)|HTTP_PROXY|HTTPS_PROXY|NO_PROXY|NODE_EXTRA_CA_CERTS)$/i.test(key)) sys[key] = process.env[key];
}
function run(cmd, args, cwd = root, env = sys, quiet = false) {
  const p = spawnSync(cmd, args, { cwd, env, stdio: quiet ? "pipe" : "inherit", encoding: "utf8" });
  if (p.error || p.status !== 0) {
    if (quiet && p.stderr?.trim()) console.error(p.stderr.trim());
    throw new Error(`${basename(cmd)} failed (${p.error?.code ?? p.status ?? p.signal}).`);
  }
  return p.stdout;
}
const winBin = join(process.env.ProgramFiles || "C:\\Program Files", "PostgreSQL", "17", "bin");
const pgDir = process.env.PG17_BIN || (win && existsSync(winBin) ? winBin : "");
const pg = name => join(pgDir, name + (win ? ".exe" : ""));
const children = [];
let work, dataDir, startedDb = false, shuttingDown = false;
let finish;
const finished = new Promise(resolve => { finish = resolve; });
function stop(code = 0) { if (!shuttingDown) { shuttingDown = true; finish(code); } }
process.on("SIGINT", () => stop());
process.on("SIGTERM", () => stop());
function serve(cwd, args, env) {
  const child = spawn(process.execPath, args, { cwd, env, stdio: "inherit" });
  children.push(child);
  child.once("error", () => stop(1));
  child.once("exit", () => stop(1));
}
async function checkPort(port) {
  const server = createServer();
  await new Promise((ok, fail) => { server.once("error", fail); server.listen(port, "127.0.0.1", ok); });
  await new Promise(ok => server.close(ok));
}
async function waitReady(url) {
  for (let i = 0; i < 100 && !shuttingDown; i++) {
    try { if ((await fetch(url, {signal: AbortSignal.timeout(2000)})).ok) return; } catch {}
    await delay(300);
  }
  throw new Error("The preview service could not start.");
}
async function main() {
  if (Number(process.versions.node.split(".")[0]) < 24 || !npmCli) throw new Error("Run npm run preview:staging with Node.js 24 or later.");
  const version = run(pg("initdb"), ["--version"], root, sys, true);
  if (!/PostgreSQL\) 17\./.test(version)) throw new Error("Set PG17_BIN to the PostgreSQL 17 bin folder.");
  for (const port of [3092, 5092, 59278]) await checkPort(port);
  for (const [cwd, marker] of [[backend, "prisma"], [frontend, "next"]]) {
    if (!existsSync(join(cwd, "node_modules", marker, "package.json"))) run(process.execPath, [npmCli, "ci"], cwd);
  }
  const { Client } = requireBackend("pg"), bcrypt = requireBackend("bcryptjs");
  work = mkdtempSync(join(tmpdir(), "loom-preview-"));
  dataDir = join(work, "cluster");
  const pwfile = join(work, "init-password"), emptyEnv = join(work, "empty.env");
  writeFileSync(emptyEnv, "", { mode: 0o600 });
  writeFileSync(pwfile, clusterPassword, { mode: 0o600 });
  run(pg("initdb"), ["-D", dataDir, "-U", clusterUser, "-A", "scram-sha-256", "--pwfile", pwfile, "--locale=C", "--encoding=UTF8"], root, sys, true);
  rmSync(pwfile);
  // pg_ctl passes -o through a platform shell. Store values in the private
  // cluster configuration so empty strings work identically on Windows and Unix.
  appendFileSync(join(dataDir, "postgresql.auto.conf"),
    "\nlisten_addresses = '127.0.0.1'\nport = 59278\nunix_socket_directories = ''\n");
  const log = join(work, "postgres.log");
  try {
    run(pg("pg_ctl"), ["-D", dataDir, "-l", log, "-w", "start"]);
  } catch (cause) {
    if (existsSync(log)) {
      const saved = join(tmpdir(), `loom-postgres-start-${randomUUID()}.log`);
      copyFileSync(log, saved);
      console.error(readFileSync(log, "utf8").trim().split(/\r?\n/).slice(-15).join("\n"));
      console.error("PostgreSQL startup log:", saved);
    }
    throw cause;
  }
  startedDb = true;
  const connection = user => `postgresql://${user}:${user === clusterUser ? clusterPassword : appPassword}@127.0.0.1:59278/${dbName}`;
  async function connect(database, user, secret) {
    const client = new Client({ host:"127.0.0.1", port:59278, database, user, password:secret });
    await client.connect(); return client;
  }
  const owner = await connect("postgres", clusterUser, clusterPassword);
  try {
    const dir = (await owner.query("SHOW data_directory")).rows[0].data_directory;
    assert.equal(resolve(dir), resolve(dataDir));
    await owner.query("CREATE DATABASE " + dbName);
    await owner.query(`CREATE ROLE ${appUser} LOGIN PASSWORD '${appPassword}'`);
  } finally { await owner.end(); }
  const buildEnv = { ...sys, DATABASE_URL:connection(clusterUser), DOTENV_CONFIG_PATH:emptyEnv };
  run(process.execPath, [npmCli, "run", "db:migrate"], backend, buildEnv);
  run(process.execPath, [npmCli, "run", "build"], backend, { ...buildEnv, DATABASE_URL:connection(appUser) });
  const shopperId = randomUUID(), orderId = randomUUID(), paymentId = randomUUID();
  const seed = await connect(dbName, clusterUser, clusterPassword);
  try {
    await seed.query("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO preview_app");
    await seed.query("REVOKE ALL ON _prisma_migrations FROM preview_app");
    const category = randomUUID(), product = randomUUID(), variant = randomUUID();
    await seed.query(`INSERT INTO categories(id,"nameEn",slug,"updatedAt") VALUES($1,'Preview flowers','flowers',now())`,[category]);
    await seed.query(`INSERT INTO products(id,"categoryId","nameEn",slug,"basePrice",status,"fulfillmentType","isFeatured","isNewArrival","updatedAt")
      VALUES($1,$2,'Sample crochet flower','sample-crochet-flower',1,'ACTIVE','READY_STOCK',true,true,now())`,[product,category]);
    await seed.query(`INSERT INTO product_variants(id,"productId",sku,"nameEn","stockQuantity","updatedAt")
      VALUES($1,$2,'PREVIEW-FLOWER','Sample flower',5,now())`,[variant,product]);
    for (const [role,email,pw] of [["CUSTOMER","shopper@example.invalid",shopperPassword],["ADMIN","admin@example.invalid",adminPassword]]) {
      await seed.query(`INSERT INTO users(id,email,"passwordHash",role,"emailVerifiedAt","updatedAt") VALUES($1,$2,$3,$4,now(),now())`,[role === "CUSTOMER" ? shopperId : randomUUID(),email,await bcrypt.hash(pw,12),role]);
    }
    await seed.query(`INSERT INTO orders(id,"orderNumber","userId",status,"customerName","customerEmail","customerPhone",
      "shippingRecipientName","shippingPhone","shippingEmirate","shippingCity","shippingArea",subtotal,"totalAmount","paidAt","updatedAt")
      VALUES($1,'LNL-2026-000001',$2,'PAID','Preview shopper','shopper@example.invalid','0000000',
      'Preview shopper','0000000','DUBAI','Dubai','Sample area',1,1,now(),now())`,[orderId,shopperId]);
    await seed.query(`INSERT INTO order_items(id,"orderId","productId","variantId","itemType","productName","variantName",sku,"unitPrice",quantity,subtotal,"fulfillmentType")
      VALUES($1,$2,$3,$4,'PRODUCT','Sample crochet flower','Sample flower','PREVIEW-FLOWER',1,1,1,'READY_STOCK')`,
      [randomUUID(),orderId,product,variant]);
    await seed.query(`INSERT INTO payments(id,"orderId",method,status,amount,currency,provider,"paidAt","updatedAt")
      VALUES($1,$2,'VISA','PAID',1,'AED','development-simulator',now(),now())`,[paymentId,orderId]);
    await seed.query(`INSERT INTO order_status_history(id,"orderId",status,note) VALUES($1,$2,'PAID','Synthetic preview payment')`,[randomUUID(),orderId]);
  } finally { await seed.end(); }
  const frontendEnv = { ...sys, BACKEND_INTERNAL_URL:api, NEXT_TELEMETRY_DISABLED:"1", NODE_ENV:"production" };
  run(process.execPath,[npmCli,"run","build"],frontend,frontendEnv);
  if (shuttingDown) return;
  serve(backend, ["dist/server.js"], {
    ...sys, ...stagingMedia, DOTENV_CONFIG_PATH:emptyEnv, NODE_ENV:"test", DATABASE_URL:connection(appUser),
    PORT:"5092", BIND_HOST:"127.0.0.1", FRONTEND_URL:origin, EMAIL_MODE:"console",
    JWT_ACCESS_SECRET:password(), JWT_REFRESH_SECRET:password(),
  });
  serve(frontend, ["node_modules/next/dist/bin/next","start","-H","127.0.0.1","-p","3092"],frontendEnv);
  await waitReady(api+"/health/ready");
  await waitReady(origin+"/login");
  if (smoke) {
    const product = await fetch(origin+"/products/sample-crochet-flower");
    assert.equal(product.status,200); assert.match(await product.text(),/Sample crochet flower/);
    for (const [email,pw,isAdmin] of [["shopper@example.invalid",shopperPassword,false],["admin@example.invalid",adminPassword,true]]) {
      const login = await fetch(origin+(isAdmin ? "/backend/api/auth/admin-login" : "/backend/api/auth/login"),{method:"POST",headers:{"content-type":"application/json",origin},body:JSON.stringify({email,password:pw})});
      assert.equal(login.status,200);
      const cookie=login.headers.getSetCookie().map(c=>c.split(";")[0]).join("; ");
      const access=await fetch(origin+"/backend/api/admin/access-check",{headers:{cookie}});
      assert.equal(access.status,isAdmin ? 200 : 403);
      const receipt=await fetch(origin+`/backend/api/customer/orders/${orderId}/payments/${paymentId}/receipt`,{headers:{cookie}});
      assert.equal(receipt.status,isAdmin ? 404 : 200);
      if (!isAdmin) assert.equal((await receipt.json()).testPayment,true);
    }
    console.log("PASS disposable shop, public product and both logins, admin permissions and owner-only test receipt.");
    stop();
  } else {
    console.log(`\nDisposable staging shop: ${origin}\nShopper: shopper@example.invalid   Password: ${shopperPassword}\nAdmin: admin@example.invalid   Password: ${adminPassword}\nCtrl+C stops the preview and discards its synthetic database.`);
  }
  process.exitCode = await finished;
}
try { await main(); }
catch (error) { console.error(error.message); process.exitCode = 1; }
finally {
  shuttingDown = true;
  await Promise.all(children.map(async child => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const exited = new Promise(ok=>child.once("exit",ok));
    child.kill("SIGTERM");
    const timer = setTimeout(()=>child.kill("SIGKILL"),10000);
    try { await exited; } finally { clearTimeout(timer); }
  }));
  if (startedDb) run(pg("pg_ctl"), ["-D",dataDir,"-m","fast","-w","stop"]);
  if (dataDir && existsSync(join(dataDir, "postmaster.pid"))) {
    console.error("Preview cluster still has a PID file. Its directory was retained:", dataDir);
  } else if (work) {
    rmSync(work,{recursive:true,force:true,maxRetries:3,retryDelay:200});
  }
}
