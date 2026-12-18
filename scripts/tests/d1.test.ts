import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { sql } from "drizzle-orm";
import { SQLiteAsyncDialect } from "drizzle-orm/sqlite-core";
import { localD1 } from "../lib/local-d1";
import { configureDatabase, db } from "../../server/db";
import { users, insertPropertySchema } from "../../shared/schema";
import { percentile, roundedInteger } from "../../shared/sqliteAnalytics";
import { DrizzleSessionStore } from "../../server/auth";
import { d1InArray } from "../../server/d1Writes";
import type { SessionData } from "express-session";
import { propertyRecordJson } from "../lib/property-record-json";

test("SQLite percentiles retain PostgreSQL interpolation, filters and null handling", async () => {
  const local=localD1(":memory:",false); configureDatabase(local.binding);
  local.sqlite.exec("CREATE TABLE samples(g INTEGER, x REAL); INSERT INTO samples VALUES (1,NULL),(1,10),(1,20),(1,40),(1,80),(2,NULL)");
  const result=await db.execute(sql`SELECT g, ${percentile(sql`x`,.5)} AS median, ${percentile(sql`x`,.25)} AS p25, ${percentile(sql`x`,.75)} AS p75, ${percentile(sql`x`,.5,sql`x >= 20`)} AS filtered FROM samples GROUP BY g ORDER BY g`);
  assert.deepEqual(result.rows,[{g:1,median:30,p25:17.5,p75:50,filtered:40},{g:2,median:null,p25:null,p75:null,filtered:null}]);
  assert.ok(new SQLiteAsyncDialect().sqlToQuery(sql`SELECT ${percentile(sql`x`, .5)} FROM samples`).sql.length<100_000);
  local.close();
});

test("D1 sessions preserve JSON, expiry, refresh and logout", async () => {
  const local = localD1(":memory:", false); configureDatabase(local.binding);
  local.sqlite.exec('CREATE TABLE sessions(sid TEXT PRIMARY KEY, sess TEXT NOT NULL, expire TEXT NOT NULL)');
  const store = new DrizzleSessionStore(60_000);
  const value = { cookie: { expires: new Date(Date.now() + 60_000) }, passport: { user: 'existing-user' } } as unknown as SessionData;
  const get = (id: string) => new Promise<SessionData | null | undefined>((resolve, reject) => store.get(id, (error, data) => error ? reject(error) : resolve(data)));
  await new Promise<void>((resolve, reject) => store.set('fixture', value, error => error ? reject(error) : resolve()));
  assert.equal((await get('fixture') as any).passport.user, 'existing-user');
  const expired = { ...value, cookie: { expires: new Date('2000-01-01') } } as SessionData;
  await new Promise<void>((resolve, reject) => store.touch('fixture', expired, error => error ? reject(error) : resolve()));
  assert.equal(await get('fixture'), null);
  await new Promise<void>((resolve, reject) => store.set('fixture', value, error => error ? reject(error) : resolve()));
  await new Promise<void>((resolve, reject) => store.destroy('fixture', error => error ? reject(error) : resolve()));
  assert.equal(await get('fixture'), null);
  local.close();
});

test("D1 large ID filters stay below parameter limits and integer medians retain ties", async () => {
  const local = localD1(":memory:", false); configureDatabase(local.binding);
  local.sqlite.exec('CREATE TABLE samples(id INTEGER); INSERT INTO samples VALUES(1),(500),(999)');
  const result = await db.execute(sql`SELECT id FROM samples WHERE ${d1InArray(sql`id`, Array.from({length: 600}, (_, i) => i))} ORDER BY id`);
  assert.deepEqual(result.rows, [{id: 1}, {id: 500}]);
  const rounded = await db.execute(sql`SELECT ${roundedInteger(sql`2.5`)} AS a, ${roundedInteger(sql`3.5`)} AS b, ${roundedInteger(sql`-2.5`)} AS c`);
  assert.deepEqual(rounded.rows, [{a: 2, b: 4, c: -2}]);
  local.close();
});

test("D1 schema preserves Date values, JSON validation and atomic publication", async () => {
  const local=localD1(":memory:",false); configureDatabase(local.binding);
  for (const name of ['0000_neon_schema.sql','0001_dataset_publication.sql']) local.sqlite.exec(readFileSync(new URL('../../migrations/d1/'+name,import.meta.url),'utf8'));
  const createdAt=new Date('2026-09-13T12:34:56.789Z');
  const [user]=await db.insert(users).values({email:'fixture@example.invalid',createdAt}).returning();
  assert.equal(user.createdAt?.toISOString(),createdAt.toISOString());
  assert.match(user.id,/^[0-9a-f-]{36}$/);
  assert.equal(insertPropertySchema.safeParse({address:'A',city:'B',state:'NY',zipCode:'10001',propertyType:'condo',dataSources:['source']}).success,true);
  local.sqlite.exec(`INSERT INTO properties(id,address,city,state,zip_code,property_type,data_sources) VALUES('property','A','B','NY','10001','condo','["verified"]')`);
  const record = JSON.parse((await db.execute(sql`SELECT ${propertyRecordJson('p')} AS record FROM properties AS p`)).rows[0].record);
  assert.deepEqual(record.data_sources, ['verified']);
  assert.equal(record.geography_id, null);
  local.sqlite.exec("INSERT INTO published_dataset_versions(id,environment,status) VALUES ('old','production','published'),('new','production','validated');");
  await assert.rejects(db.execute(sql`INSERT INTO dataset_publication_requests(candidate_id,environment) VALUES ('new','production')`), /no market snapshots/);
  assert.equal(local.sqlite.prepare("SELECT status FROM published_dataset_versions WHERE id='old'").get()!.status,'published');
  local.sqlite.exec("INSERT INTO canonical_geographies(id,type,state,canonical_name) VALUES ('geo','zip','NY','test'); INSERT INTO market_snapshots_v2(id,dataset_version_id,geography_id,period_start,period_end,transaction_count,source_coverage,confidence) VALUES ('market','new','geo','2025-01-01','2026-01-01',10,'{}','high'); INSERT INTO ranking_snapshots(id,dataset_version_id,geography_id,score_version,rank,eligible,price_trend_score,transaction_velocity_score,liquidity_score,comp_depth_score,confidence_score,total_score) VALUES ('ranking','new','geo','test',1,1,50,50,50,50,50,50);");
  await assert.rejects(db.execute(sql`INSERT INTO dataset_publication_requests(candidate_id,environment) VALUES ('new','staging')`),/environment/);
  await db.execute(sql`INSERT INTO dataset_publication_requests(candidate_id,environment) VALUES ('new','production')`);
  assert.equal(local.sqlite.prepare('SELECT id FROM current_published_dataset').get()!.id,'new');
  assert.equal(local.sqlite.prepare("SELECT status FROM published_dataset_versions WHERE id='old'").get()!.status,'retired');
  local.close();
});

test("legacy unit suffix lookups execute on D1 and preserve borough filtering", async () => {
  const { storage } = await import('../../server/storage');
  const local = localD1(':memory:', false); configureDatabase(local.binding);
  for (const name of ['0000_neon_schema.sql','0001_dataset_publication.sql']) local.sqlite.exec(readFileSync(new URL('../../migrations/d1/'+name,import.meta.url),'utf8'));
  try {
    assert.equal(await storage.getCondoUnitBySuffix('123456'), undefined);
    assert.equal(await storage.getCondoUnitBySuffixAndBorough('123456','Staten Island'), undefined);
    assert.equal(await storage.getCondoUnitBySuffix9('012345678','Manhattan'), undefined);
  } finally { local.close(); }
});

test("unit pages read comparable sales and neighboring units by building", async (t) => {
  const { getMetaForUrl } = await import("../../server/seoMetaTags");
  const local = localD1(":memory:", false);
  t.after(() => local.close());
  for (const migration of ["0000_neon_schema.sql", "0001_dataset_publication.sql", "0002_query_indexes.sql"]) {
    local.sqlite.exec(readFileSync(new URL("../../migrations/d1/" + migration, import.meta.url), "utf8"));
  }
  local.sqlite.exec(`
    INSERT INTO published_dataset_versions(id, environment, status) VALUES ('release', 'production', 'published');
    INSERT INTO canonical_geographies(id, type, state, zip_code, canonical_name) VALUES ('zip', 'zip', 'NY', '10021', '10021');
    INSERT INTO market_snapshots_v2(dataset_version_id, geography_id, period_start, period_end, transaction_count, source_coverage, confidence)
    VALUES ('release', 'zip', '2025-01-01', '2026-01-01', 10, '{}', 'high');
    INSERT INTO condo_units(unit_bbl, base_bbl, unit_designation, slug, building_display_address, latitude, longitude, zip_code, geography_id)
    VALUES ('1001001001', '1001000001', '1A', 'subject', '1 Main St', 40.7, -74, '10021', 'zip'),
           ('1001001002', '1001000001', '2A', 'same-building', '1 Main St', 40.7, -74, '10021', 'zip'),
           ('1002001001', '1002000001', '1B', 'other-building', '2 Main St', 40.7, -74, '10021', 'zip');
    INSERT INTO sales(unit_bbl, base_bbl, sale_price, sale_date, match_method)
    SELECT unit_bbl, base_bbl, 750000, strftime('%Y-%m-%dT%H:%M:%f', 'now') || '000Z', 'unit_bbl' FROM condo_units;
  `);
  configureDatabase(local.binding);
  const runQuery = db.execute.bind(db);
  const dialect = new SQLiteAsyncDialect();
  const buildingPlans: string[][] = [];
  t.mock.method(db, "execute", (statement: Parameters<typeof db.execute>[0]) => {
    const query = dialect.sqlToQuery(statement);
    if (query.sql.includes("s.raw_apt_number") || query.sql.includes("sibling_sale")) {
      const plan = local.sqlite.prepare("EXPLAIN QUERY PLAN " + query.sql).all(...query.params);
      buildingPlans.push(plan.map((row: { detail: string }) => row.detail));
    }
    return runQuery(statement);
  });
  const page = await getMetaForUrl("/unit/subject");
  assert.match(page?.bodyHtml ?? "", /href="\/unit\/same-building"/);
  assert.doesNotMatch(page?.bodyHtml ?? "", /href="\/unit\/other-building"/);
  assert.equal(buildingPlans.length, 2);
  for (const plan of buildingPlans) {
    assert.ok(plan.some(step => /SEARCH .* USING (?:COVERING )?INDEX .*\(base_bbl=\?\)/.test(step)), plan.join("\n"));
    assert.ok(!plan.some(step => step.includes("idx_condo_units_type_hint")), plan.join("\n"));
  }
});

test("ZIP history calculates the median of the filtered sales, not the mean of annual medians", async t => {
  const { getZipPriceHistory } = await import("../../server/zipPriceHistory");
  const local = localD1(":memory:", false);
  t.after(() => local.close());
  configureDatabase(local.binding);
  local.sqlite.exec(`
    CREATE TABLE properties(id TEXT, zip_code TEXT, sqft INTEGER);
    CREATE TABLE sales(property_id TEXT, sale_date TEXT, sale_price INTEGER);
    INSERT INTO properties VALUES ('a','10021',1000),('b','10022',0);
    INSERT INTO sales VALUES ('a','2023-01-10',100000),('a','2023-01-12',200000),
      ('a','2023-02-01',300000),('a','2025-12-20',2000000),
      ('a','2009-12-01',220000),('a','2023-01-01',1),('b','2025-01-01',290000);
  `);
  const history = await getZipPriceHistory("10021");
  assert.equal(history.summary?.totalSales, 4);
  assert.equal(history.summary?.allTimeMedian, 250000);
  assert.equal(history.summary?.latestYoyPct, null);
  assert.equal(history.years[0].p25Price, 150000);
  assert.equal(history.years[0].p75Price, 250000);
  assert.equal(history.years[0].medianPpsf, 200);
  assert.equal((await getZipPriceHistory("10022")).summary?.allTimeMedian, 290000);
  assert.deepEqual(await getZipPriceHistory("99999"), { years: [], summary: null });
});

test("ZIP HTML metadata uses the published sample and does not treat ZIP codes as cities", async t => {
  const { getMetaForUrl } = await import("../../server/seoMetaTags");
  const { zipReportCopy } = await import("../../shared/zipReportCopy");
  const local = localD1(":memory:", false);
  t.after(() => local.close());
  for (const migration of ["0000_neon_schema.sql", "0001_dataset_publication.sql", "0002_query_indexes.sql"]) {
    local.sqlite.exec(readFileSync(new URL("../../migrations/d1/" + migration, import.meta.url), "utf8"));
  }
  local.sqlite.exec(`
    INSERT INTO published_dataset_versions(id, environment, status) VALUES ('v', 'production', 'published');
    INSERT INTO canonical_geographies(id, type, state, zip_code, canonical_name) VALUES ('z','zip','NY','10021','ZIP 10021');
    INSERT INTO market_snapshots_v2(dataset_version_id, geography_id, period_start, period_end, median_price, transaction_count, source_coverage, confidence)
      VALUES ('v','z','2026-05-01','2026-11-01',1992750,10,'{}','high');
    INSERT INTO properties(id,address,city,state,zip_code,property_type,latitude,longitude,last_sale_price,geography_id)
      VALUES ('p','1 Main St','Manhattan','NY','10021','condo',40.7,-74,750000,'z');
    INSERT INTO sales(property_id,sale_price,sale_date,match_method) VALUES ('p',750000,datetime('now'),'address');
  `);
  configureDatabase(local.binding);
  const page = await getMetaForUrl("/neighborhood/10021?geoType=zip");
  const expected = zipReportCopy("10021", { transactionCount: 10, medianPrice: 1992750 });
  assert.equal(page?.title, expected.title);
  assert.equal(page?.h1, expected.h1);
  assert.equal(page?.description, expected.description);
  assert.match(page?.bodyHtml ?? "", /2026-05-01 through 2026-10-31/);
  assert.doesNotMatch(JSON.stringify(page?.jsonLd), /addressLocality/);
});
