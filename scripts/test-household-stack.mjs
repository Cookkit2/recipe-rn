// Disposable local PostgreSQL, Supabase Auth and PostgREST. No cloud credentials or project URL.
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

const prefix = "ck-" + randomUUID().slice(0, 12);
const secret = randomBytes(48).toString("hex");
const password = randomBytes(24).toString("hex");
const db = prefix + "-db";
const containers = [];
function docker(args, input) {
  return execFileSync("docker", args, {
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();
}
function sql(input) {
  return docker(
    ["exec", "-i", db, "psql", "-X", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-tA"],
    input
  );
}
function run(suffix, image, env, port) {
  const name = prefix + "-" + suffix;
  docker([
    "run",
    "-d",
    "--name",
    name,
    "--network",
    prefix,
    ...(port ? ["-p", "127.0.0.1::" + port] : []),
    ...Object.entries(env).flatMap(([k, v]) => ["-e", k + "=" + v]),
    image,
  ]);
  containers.push(name);
  if (port) return "http://" + docker(["port", name, port + "/tcp"]);
}
async function ready(probe) {
  for (let i = 0; i < 90; i++) {
    try {
      if (await probe()) return;
    } catch {}
    await delay(500);
  }
  throw new Error("Local service did not start");
}
async function request(url, method = "GET", body, token, expected = 200) {
  const r = await fetch(url, {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
      Prefer: "return=representation",
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  const data = await r.json().catch(() => null);
  assert.equal(
    r.status,
    expected,
    method + " " + new URL(url).pathname + " returned " + r.status + " " + (data?.code ?? "")
  );
  return data;
}
docker(["network", "create", prefix]);
try {
  run("db", "postgres:17-alpine", { POSTGRES_PASSWORD: password });
  await ready(() =>
    docker(["exec", db, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]).includes("accepting")
  );
  sql(`create schema auth; create role anon nologin; create role authenticated nologin;
  create function auth.uid() returns uuid stable language sql as
  $$ select nullif(current_setting('request.jwt.claims',true)::json->>'sub','')::uuid $$;
  grant usage on schema auth to authenticated;
  create role gateway login password '${password}' noinherit; grant anon,authenticated to gateway;`);
  const auth = run(
    "auth",
    "supabase/gotrue:v2.177.0",
    {
      GOTRUE_API_HOST: "0.0.0.0",
      GOTRUE_API_PORT: "9999",
      GOTRUE_SITE_URL: "http://localhost",
      API_EXTERNAL_URL: "http://localhost:9999",
      GOTRUE_DB_DRIVER: "postgres",
      GOTRUE_DB_DATABASE_URL: `postgres://postgres:${password}@${db}/postgres?sslmode=disable&search_path=auth`,
      GOTRUE_EXTERNAL_ANONYMOUS_USERS_ENABLED: "true",
      GOTRUE_JWT_SECRET: secret,
      GOTRUE_JWT_AUD: "authenticated",
      GOTRUE_JWT_DEFAULT_GROUP_NAME: "authenticated",
    },
    9999
  );
  await ready(async () => (await fetch(auth + "/health")).ok);
  const users = [];
  for (let i = 0; i < 3; i++) {
    const { user, access_token } = await request(auth + "/signup", "POST", { data: {} });
    assert.ok(user.is_anonymous && access_token);
    users.push({ id: user.id, token: access_token });
  }
  const [owner, member, guest] = users;
  const home = randomUUID();
  // Supply only the pre-existing tables used by the migration and the stock conflict check.
  sql(`create table public.households(id uuid primary key);
    create table public.household_members(user_id uuid references auth.users(id), household_id uuid references households(id), primary key(user_id,household_id));
    create table public.feature_flags(key text primary key,enabled boolean);
    create table public.stock(id uuid primary key, household_id uuid references households(id),quantity numeric,updated_at timestamptz);
    grant select on household_members to authenticated;
    alter table household_members enable row level security;
    create policy own_membership on household_members for select to authenticated using (user_id=auth.uid());
    grant select, insert, update on stock to authenticated;
    alter table stock enable row level security;
    create policy member_stock on stock to authenticated using(exists(select 1 from household_members m where m.household_id=stock.household_id and m.user_id=auth.uid()));
    insert into households values('${home}');
    insert into household_members values('${owner.id}','${home}'),('${member.id}','${home}');`);
  sql(
    readFileSync(
      new URL("../supabase/migrations/202612120001_household_cookbook.sql", import.meta.url),
      "utf8"
    )
  );
  const rest = run(
    "api",
    "postgrest/postgrest:v12.2.12",
    {
      PGRST_DB_URI: `postgres://gateway:${password}@${db}/postgres?sslmode=disable`,
      PGRST_DB_ANON_ROLE: "anon",
      PGRST_JWT_SECRET: secret,
    },
    3000
  );
  await ready(async () => (await fetch(rest)).ok);
  const list = rest + "/household_recipes";
  const entry = {
    household_id: home,
    author_id: owner.id,
    source_key: "rice",
    snapshot: { version: 1, title: "Rice", ingredients: [], instructions: [] },
  };
  const [published] = await request(list, "POST", entry, owner.token, 201);
  await request(list, "POST", entry, owner.token, 409);
  for (const invalid of [{ title: null }, { title: 42 }, { version: null }, { version: "1" }]) {
    await request(
      list,
      "POST",
      { ...entry, source_key: "bad", snapshot: { ...entry.snapshot, ...invalid } },
      owner.token,
      400
    );
  }
  const read = (account) =>
    request(
      list + "?select=id,author_id,title:snapshot->>title&household_id=eq." + home,
      "GET",
      undefined,
      account.token
    );
  assert.deepEqual(await read(member), [{ id: published.id, author_id: owner.id, title: "Rice" }]);
  assert.deepEqual(await read(guest), []);
  await request(list, "POST", { ...entry, author_id: guest.id }, guest.token, 403);
  await request(list, "POST", { ...entry, source_key: "another" }, member.token, 403);
  assert.deepEqual(
    await request(list + "?id=eq." + published.id, "DELETE", undefined, member.token),
    []
  );
  const stock = rest + "/stock";
  const id = randomUUID();
  const stamp = "2026-10-01T01:00:00.123456Z";
  await request(
    stock,
    "POST",
    { id, household_id: home, quantity: 3, updated_at: stamp },
    owner.token,
    201
  );
  const condition = stock + "?id=eq." + id + "&updated_at=eq." + stamp;
  assert.equal(
    (
      await request(
        condition,
        "PATCH",
        { quantity: 2, updated_at: "2026-10-01T01:00:00.123457Z" },
        member.token
      )
    ).length,
    1
  );
  assert.deepEqual(await request(condition, "PATCH", { quantity: 8 }, owner.token), []);
  assert.deepEqual(await request(stock, "GET", undefined, guest.token), []);
  sql(`delete from household_members where user_id='${member.id}';`);
  assert.deepEqual(await read(member), []);
  assert.deepEqual(await request(stock, "GET", undefined, member.token), []);
  sql(`insert into household_members values('${member.id}','${home}');`);
  assert.equal((await read(member)).length, 1);
  assert.equal((await request(stock, "GET", undefined, member.token))[0].quantity, 2);
  // Another device's last pull can be newer than an offline removal.
  const delta =
    stock +
    "?household_id=eq." +
    home +
    "&or=(updated_at.gt.2026-10-02T00:00:00.000Z,quantity.eq.0)&order=id.asc&limit=500";
  assert.deepEqual(await request(delta, "GET", undefined, owner.token), []);
  const removed = await request(
    stock + "?id=eq." + id + "&updated_at=eq.2026-10-01T01:00:00.123457Z",
    "PATCH",
    { quantity: 0, updated_at: "2026-10-01T01:01:00Z" },
    member.token
  );
  assert.equal(removed.length, 1);
  assert.equal(removed[0].quantity, 0);
  assert.deepEqual(await request(delta, "GET", undefined, owner.token), removed);
  assert.deepEqual(await request(delta, "GET", undefined, guest.token), []);
  assert.equal(
    (await request(list + "?id=eq." + published.id, "DELETE", undefined, owner.token)).length,
    1
  );
  assert.deepEqual(await read(member), []);
  console.log(
    "PASS: 3 Supabase Auth users, cookbook read/write isolation, duplicate rejection, conditional stock changes, late offline removal, leave/rejoin and unpublish"
  );
} catch (error) {
  console.error(
    String(error.stderr || error.message)
      .replaceAll(password, "[redacted]")
      .replaceAll(secret, "[redacted]")
      .slice(0, 490)
  );
  process.exitCode = 1;
} finally {
  for (const name of containers.reverse()) docker(["rm", "-f", "-v", name]);
  docker(["network", "rm", prefix]);
}
