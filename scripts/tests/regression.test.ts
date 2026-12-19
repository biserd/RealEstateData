import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { apiCatalogResponse, appendApiDiscoveryLinks } from "../../server/apiDiscovery";
import { dataMarketingHtml, findDataMarketingPage } from "../../server/dataMarketingDocument";
import { marketingPages } from "../../server/dataMarketingContent";
import { dataMarketingMeta, getStaticSitemapEntries, injectMetaTags } from "../../server/seoMetaTags";
import { generatedDocumentResponse, routeSpecificDocumentTemplate } from "../../server/documentResponse";
import { canonicalRedirectTarget, isDatabaseBackedPagePath, isPrivatePagePath } from "../../server/entityPagePolicy";
import { inferTriStateFromZip, normalizeZipCode } from "../../shared/triStateGeography";
import { assertDatabaseWriteAllowed } from "../lib/database-safety";
import {
  buildNycBbl,
  classifyUnitType,
  normalizeUnitDesignation,
  parseMoney,
  saleFingerprint,
} from "../lib/real-estate-normalization";
import {
  buildMarketSnapshots,
  buildRankings,
  candidatePasses,
  selectComparableSales,
  validateCandidate,
  type PublicPropertyFact,
  type VerifiedSaleFact,
} from "../../pipeline/analytics";
import { assertSourceMayPublish } from "../../pipeline/contracts";
import { sourceById } from "../../pipeline/sourceCatalog";
import { buildings, condoUnits, marketAggregates, properties, sales } from "../../shared/schema";

test("database-backed URL policy recognizes only supported entity pages", () => {
  assert.equal(isDatabaseBackedPagePath("/unit/example-123"), true);
  assert.equal(isDatabaseBackedPagePath("/properties/abc"), true);
  assert.equal(isDatabaseBackedPagePath("/property/legacy-id"), true);
  assert.equal(isDatabaseBackedPagePath("/building/1012345678"), true);
  assert.equal(isDatabaseBackedPagePath("/unit/"), false);
  assert.equal(isDatabaseBackedPagePath("/guides/example"), false);
});

test("account and API-key routes are explicitly private", () => {
  for (const path of ["/login", "/register", "/forgot-password", "/reset-password", "/checkout/success", "/saved-properties", "/admin-console", "/settings", "/portfolio", "/api-access"]) {
    assert.equal(isPrivatePagePath(path), true, path);
  }
  assert.equal(isPrivatePagePath("/developers"), false);
});

test("agent discovery advertises only the existing API-key partner API", async () => {
  const catalogUrl = "https://realtorsdashboard.com/.well-known/api-catalog";
  const getResponse = apiCatalogResponse(new Request(catalogUrl));
  assert.equal(getResponse.status, 200);
  assert.match(getResponse.headers.get("content-type") || "", /^application\/linkset\+json; profile=/);
  assert.match(getResponse.headers.get("link") || "", /rel="api-catalog"/);
  const catalog = await getResponse.json() as { linkset: Array<Record<string, unknown>> };
  const items = catalog.linkset[0].item as Array<{ href: string }>;
  assert.deepEqual(items.map((item) => item.href), [
    "https://realtorsdashboard.com/api/external/properties",
    "https://realtorsdashboard.com/api/external/market-stats",
    "https://realtorsdashboard.com/api/external/up-and-coming",
    "https://realtorsdashboard.com/api/external/datasets",
    "https://realtorsdashboard.com/api/external/housing-markets",
    "https://realtorsdashboard.com/api/external/florida/sales",
    "https://realtorsdashboard.com/api/external/nyc/sales",
  ]);
  assert.equal(catalog.linkset[1].anchor, items[0].href);
  const headResponse = apiCatalogResponse(new Request(catalogUrl, { method: "HEAD" }));
  assert.equal(headResponse.status, 200);
  assert.equal(await headResponse.text(), "");
  assert.match(headResponse.headers.get("link") || "", /rel="service-desc"/);
  assert.equal(apiCatalogResponse(new Request(catalogUrl, { method: "POST" })).status, 405);
  assert.equal(apiCatalogResponse(new Request("https://www.realtorsdashboard.com/.well-known/api-catalog")).headers.get("location"), catalogUrl);

  const links = new Headers();
  appendApiDiscoveryLinks(links, true);
  assert.match(links.get("link") || "", /rel="api-catalog"/);
  assert.match(links.get("link") || "", /rel="service-desc"/);

  const spec = JSON.parse(readFileSync(new URL("../../client/public/openapi.json", import.meta.url), "utf8"));
  assert.equal(spec.servers[0].url, "https://realtorsdashboard.com");
  assert.equal(spec.components.securitySchemes.apiKey.name, "x-api-key");
  for (const path of ["/api/external/properties", "/api/external/properties/{id}", "/api/external/market-stats", "/api/external/comps/{propertyId}", "/api/external/zip/{zipCode}", "/api/external/up-and-coming"]) {
    assert.ok(spec.paths[path]?.get, path);
  }
  const developerDocs = readFileSync(new URL("../../client/src/pages/Developers.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(developerDocs, /api\.realtorsdashboard\.com/);
  const worker = readFileSync(new URL("../../server/worker.ts", import.meta.url), "utf8");
  assert.match(worker, /appendApiDiscoveryLinks\(headers\)/);
  assert.match(worker, /apiCatalogResponse\(request\)/);
});

test("agent discovery static documents are real Markdown and compatible JSON manifests", () => {
  const llms = readFileSync("client/public/llms.txt", "utf8");
  assert.match(llms, /^# Realtors Dashboard\s*$/m);
  assert.match(llms, /\[[^\]]+\]\(https:\/\/realtorsdashboard\.com\//);
  const ard = JSON.parse(readFileSync("client/public/.well-known/ard.json", "utf8"));
  const catalog = JSON.parse(readFileSync("client/public/.well-known/ai-catalog.json", "utf8"));
  assert.deepEqual(ard, catalog);
  assert.equal(ard.specVersion, "1.0");
  assert.equal(ard.entries.length, 1);
  assert.match(ard.entries[0].identifier, /^urn:air:realtorsdashboard\.com:/);
  assert.equal(ard.entries[0].url, "https://realtorsdashboard.com/openapi.json");
  assert.equal(ard.entries[0].type, "application/json");
  assert.equal(ard.entries[0].data, undefined);
});

test("generated HTML honors gzip support and retains an identity fallback", async () => {
  const requestUrl = "https://realtorsdashboard.com/";
  const headers = new Headers({ "content-type": "text/html; charset=utf-8", etag: "template-etag", "content-length": "10" });
  const html = "<html><body>Mobile document</body></html>";
  const gzip = generatedDocumentResponse(new Request(requestUrl, { headers: { "accept-encoding": "br, gzip" } }), html, 200, headers);
  assert.equal(gzip.headers.get("content-encoding"), "gzip");
  assert.equal(gzip.headers.get("etag"), null);
  assert.equal(gzip.headers.get("content-length"), null);
  assert.match(gzip.headers.get("vary") || "", /Accept-Encoding/);
  assert.equal(await new Response(gzip.body!.pipeThrough(new DecompressionStream("gzip"))).text(), html);
  const identity = generatedDocumentResponse(new Request(requestUrl, { headers: { "accept-encoding": "gzip;q=0" } }), html, 200, headers);
  assert.equal(identity.headers.get("content-encoding"), null);
  assert.equal(await identity.text(), html);
});

test("homepage module preload does not leak onto other routes", () => {
  const html = '<head><link rel="modulepreload" href="/assets/Landing-example.js" data-home-route-preload=""></head><!--ssr-home-start--><div id="root" data-ssr-home="true"><h1>Home</h1></div><!--ssr-home-end-->';
  assert.equal(routeSpecificDocumentTemplate(html, "/"), html);
  assert.doesNotMatch(routeSpecificDocumentTemplate(html, "/tools"), /Landing-example/);
  assert.doesNotMatch(routeSpecificDocumentTemplate(html, "/tools"), /data-ssr-home|<h1>Home/);
  assert.match(routeSpecificDocumentTemplate(html, "/tools"), /<div id="root"><\/div>/);
});

test("the browser Google tag is absent after the Zaraz cutover", () => {
  const html = readFileSync(new URL("../../client/index.html", import.meta.url), "utf8");
  assert.doesNotMatch(html, /googletagmanager\.com|gtag\(|dataLayer/);
});

test("prose typography ships with its lazy routes instead of the homepage CSS", () => {
  const globalTailwind = readFileSync(new URL("../../tailwind.config.ts", import.meta.url), "utf8");
  const typography = readFileSync(new URL("../../client/src/typography.css", import.meta.url), "utf8");
  assert.doesNotMatch(globalTailwind, /require\("@tailwindcss\/typography"\)/);
  assert.match(typography, /@tailwind components/);
  for (const page of ["Privacy", "Terms", "UnitDetail"]) {
    const source = readFileSync(new URL(`../../client/src/pages/${page}.tsx`, import.meta.url), "utf8");
    assert.match(source, /import "\.\.\/typography\.css"/);
  }
});

test("SEO routing, sitemaps, and social assets enforce the indexability contract", () => {
  const worker = readFileSync(new URL("../../server/worker.ts", import.meta.url), "utf8");
  const wrangler = readFileSync(new URL("../../wrangler.jsonc", import.meta.url), "utf8");
  const routes = readFileSync(new URL("../../server/routes.ts", import.meta.url), "utf8");
  const storage = readFileSync(new URL("../../server/storage.ts", import.meta.url), "utf8");
  const seo = readFileSync(new URL("../../server/seoMetaTags.ts", import.meta.url), "utf8");
  const tools = readFileSync(new URL("../../client/src/pages/Tools.tsx", import.meta.url), "utf8");
  const image = readFileSync(new URL("../../client/public/og-image.png", import.meta.url));
  assert.match(wrangler, /"\/\*"[\s\S]*"!\/assets\/\*"/);
  assert.match(worker, /status: 404/);
  assert.match(worker, /status: 503/);
  assert.match(worker, /"retry-after": "120"/);
  assert.match(worker, /accept\.includes\("\*\/\*"\)/);
  assert.match(worker, /x-robots-tag/);
  assert.match(worker, /seo\.injectMetaTags\(html, [\s\S]*?"https:\/\/realtorsdashboard\.com"\)/);
  assert.match(routes, /current_market_snapshots/);
  assert.match(routes, /User-agent: Googlebot\s+Allow: \//);
  assert.doesNotMatch(routes, /const baseUrl = `https:\/\/\$\{req\.get\("host"\)\}`/);
  assert.doesNotMatch(routes, /<changefreq>|<priority>/);
  assert.match(storage, /MAX\(COALESCE\(s\.created_at, s\.sale_date\)\)/);
  assert.doesNotMatch(routes, /\{ url: "\/api-access"/);
  assert.doesNotMatch(seo, /verified ACRIS (?:dataset|record)/);
  assert.match(seo, /return null;/);
  assert.doesNotMatch(seo, /SingleFamilyResidence/);
  for (const route of ["/tools", "/tools/nyc-zip-market-snapshot", "/tools/nyc-price-per-square-foot", "/tools/nyc-neighborhood-momentum"]) {
    assert.match(seo, new RegExp(route.replaceAll("/", "\\/")), route);
  }
  assert.match(tools, /matchMode === "exact"/);
  assert.match(tools, /will not substitute state-wide or unrelated data/);
  assert.doesNotMatch(tools, /google\.maps|maps\.googleapis|MapContainer/i);
  assert.equal(image.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
});

test("free tool landing pages have indexable server metadata and sitemap entries", async () => {
  process.env.DATABASE_URL ||= "postgresql://test:test@127.0.0.1:5432/test";
  const { getMetaForUrl, getStaticSitemapEntries } = await import("../../server/seoMetaTags");
  const paths = [
    "/tools",
    "/tools/nyc-zip-market-snapshot",
    "/tools/nyc-price-per-square-foot",
    "/tools/nyc-neighborhood-momentum",
  ];
  const sitemapPaths = new Set(getStaticSitemapEntries().map((entry) => entry.path));
  for (const path of paths) {
    const meta = await getMetaForUrl(`${path}?zip=10001`);
    assert.equal(meta?.canonicalPath, path, path);
    assert.match(meta?.bodyHtml || "", /recorded|tools/i, path);
    assert.equal(sitemapPaths.has(path), true, path);
  }
});

test("release history is present in the canonical HTML before JavaScript runs", async () => {
  const { getMetaForUrl, getStaticSitemapEntries } = await import("../../server/seoMetaTags");
  const { releaseNotes, releaseNotesPage } = await import("../../shared/releaseNotes");
  const meta = await getMetaForUrl("/release-notes");
  assert.equal(meta?.canonicalPath, "/release-notes");
  assert.equal(meta?.title, releaseNotesPage.title);
  assert.equal(meta?.h1, releaseNotesPage.heading);
  assert.ok(meta?.bodyHtml?.includes(releaseNotesPage.intro));
  for (const release of releaseNotes) {
    assert.ok(meta.bodyHtml.includes(release.date));
    assert.ok(meta.bodyHtml.includes(release.version));
  }
  assert.match(meta.bodyHtml, /Developer API Access/);
  assert.equal(getStaticSitemapEntries().find((entry) => entry.path === "/release-notes")?.lastmod, releaseNotesPage.updatedOn);
});

test("the published sitemap serves a unique canonical inventory without a database connection", async () => {
  const { getSitemapXml, getPublishedPageFallback, isRetiredPublishedPath, publishedSitemap } = await import("../../server/publishedSitemaps");
  const { publishedHomepageSnapshot } = await import("../../shared/publishedHomepageSnapshot");
  const locs = (xml: string) => [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
  const index = getSitemapXml("/sitemap.xml")!;
  assert.match(index, /<sitemapindex\b/);
  assert.equal(publishedSitemap.datasetVersionId, publishedHomepageSnapshot.datasetVersionId);
  assert.equal(publishedSitemap.properties.length, publishedHomepageSnapshot.publicProperties);
  assert.equal(publishedSitemap.units.length, publishedHomepageSnapshot.saleBackedUnits);
  const listed = new Set<string>();
  for (const child of locs(index)) {
    const url = new URL(child);
    assert.equal(url.origin, "https://realtorsdashboard.com");
    const xml = getSitemapXml(url.pathname)!;
    assert.match(xml, /<urlset\b/);
    const pages = locs(xml);
    assert.ok(pages.length > 0 && pages.length <= 50000);
    for (const page of pages) {
      const url = new URL(page);
      assert.equal(url.origin, "https://realtorsdashboard.com");
      assert.equal(url.href, page);
      assert.equal(url.hash, "");
      assert.equal(isRetiredPublishedPath(url.pathname), false, page);
      assert.equal(listed.has(page), false, page);
      listed.add(page);
      if (/^\/(?:unit|properties|browse|neighborhood)\//.test(url.pathname)) {
        const fallback = getPublishedPageFallback(url.pathname, url.search);
        assert.equal(fallback?.canonicalPath, url.pathname + url.search, page);
        assert.ok(fallback?.bodyHtml && fallback.h1, page);
      }
    }
  }
  assert.equal(listed.has("https://realtorsdashboard.com/login"), false);
  assert.equal(getSitemapXml("/sitemap-units-999.xml"), undefined);
  assert.equal(getPublishedPageFallback("/unit/unpublished-record", ""), undefined);
});

test("published sale HTML retains the address, sale and local links when D1 is unavailable", async () => {
  const { getPublishedPageFallback, publishedSalesForZip, publishedSitemap } = await import("../../server/publishedSitemaps");
  const sample = publishedSitemap.units.find(([, , label, amount, date]) => {
    const zip = label.match(/, (\d{5})$/)?.[1];
    return zip && amount && date && publishedSalesForZip(zip).length > 1;
  });
  assert.ok(sample);
  const [path, , label, amount, date] = sample;
  const meta = getPublishedPageFallback(path, "");
  assert.ok(meta);
  const html = injectMetaTags('<div id="root"></div>', meta, "https://realtorsdashboard.com");
  assert.ok(html.includes(`data-record-path="${path}"`));
  assert.ok(html.includes(`data-sale-price="${amount}" data-sale-date="${date}"`));
  assert.equal(meta.h1, label);
  assert.ok(html.includes("$" + amount!.toLocaleString("en-US")));
  assert.ok(html.includes("Other recorded sales in ZIP " + label.slice(-5)));
  assert.ok(!html.includes(`href="${path}"`));
  assert.ok(!html.includes("data-open-dashboard"));
  const degraded = injectMetaTags('<div id="root"></div>', { ...meta, deferInteractiveData: true }, "");
  assert.ok(degraded.includes("data-open-dashboard"));
  assert.ok(!injectMetaTags('<div id="root"></div>', { ...meta, robots: "noindex" }, "").includes("data-record-path"));
});

test("every published property and unit has a crawlable link from its ZIP report", async () => {
  const { publishedCrawlLinks, publishedSalesForZip, publishedSitemap, publishedZipLinks } = await import("../../server/publishedSitemaps");
  const directory = publishedCrawlLinks("/browse/ny");
  const linkedSales = new Set<string>();
  for (const { path } of publishedZipLinks) {
    assert.ok(directory.includes(`href="${path}"`), path);
    const zip = path.match(/^\/neighborhood\/(\d{5})\?geoType=zip$/)![1];
    const report = publishedCrawlLinks(`/neighborhood/${zip}`);
    const links = [...report.matchAll(/href="(\/(?:properties|unit)\/[^"]+)"/g)].map((match) => match[1]);
    assert.deepEqual(links, publishedSalesForZip(zip).map((sale) => sale.path));
    for (const link of links) {
      assert.equal(linkedSales.has(link), false, link);
      linkedSales.add(link);
    }
  }
  assert.deepEqual(linkedSales, new Set([...publishedSitemap.properties, ...publishedSitemap.units].map(([path]) => path)));
});

test("HEAD preserves the document status without a response body", async () => {
  const { generatedDocumentResponse } = await import("../../server/documentResponse");
  const response = generatedDocumentResponse(
    new Request("https://realtorsdashboard.com/unit/missing", { method: "HEAD" }),
    "<h1>Page not found</h1>", 404, new Headers({ "x-robots-tag": "noindex" }),
  );
  assert.equal(response.status, 404);
  assert.equal(response.body, null);
  assert.equal(response.headers.get("x-robots-tag"), "noindex");
});

test("public page predicates use one published, canonical, non-quarantined contract", () => {
  const eligibility = readFileSync(new URL("../../server/publicPageEligibility.ts", import.meta.url), "utf8");
  const storage = readFileSync(new URL("../../server/storage.ts", import.meta.url), "utf8");
  const seo = readFileSync(new URL("../../server/seoMetaTags.ts", import.meta.url), "utf8");
  assert.match(eligibility, /current_market_snapshots/);
  assert.match(eligibility, /canonical_geographies/);
  assert.match(eligibility, /data_quality_quarantine/);
  assert.match(eligibility, /BETWEEN 100000 AND 100000000/);
  assert.match(eligibility, /unit_designation\)\) GLOB 'COMM\*'/);
  assert.match(eligibility, /unit_designation\)\) GLOB 'STOR\*'/);
  assert.match(storage, /publicPropertyPageSql/);
  assert.match(storage, /publicUnitPageSql/);
  assert.match(storage, /recent_sale_quarantine/);
  assert.match(storage, /getRecentSalesForArea[\s\S]*publicPropertyPredicate\(\)/);
  assert.match(seo, /publicPropertyPageSql/);
  assert.match(seo, /publicUnitPageSql/);
});

test("legacy entity URLs redirect only when the canonical path differs", () => {
  assert.equal(canonicalRedirectTarget("/unit/1012345678", "/unit/canonical-1012345678"), "/unit/canonical-1012345678");
  assert.equal(canonicalRedirectTarget("/unit/canonical-1012345678", "/unit/canonical-1012345678"), null);
});

test("NYC identifiers are normalized without inventing data", () => {
  assert.equal(buildNycBbl("Manhattan", "1515", "1552"), "1015151552");
  assert.equal(buildNycBbl("unknown", "1515", "1552"), null);
  assert.equal(normalizeUnitDesignation("Unit e4a"), "E4A");
});

test("source values are validated and deterministic", () => {
  assert.equal(parseMoney("$1,250,000.00"), 1_250_000);
  assert.equal(parseMoney("$0"), null);
  assert.equal(classifyUnitType("Parking Space P2"), "parking");
  assert.equal(classifyUnitType("STORH"), "storage");
  assert.equal(classifyUnitType("COMM5"), "commercial");
  assert.equal(classifyUnitType("RTL2"), "commercial");
  assert.equal(classifyUnitType("PROF2"), "commercial");
  assert.equal(classifyUnitType("4A"), "residential");

  const input = {
    saleDate: new Date("2026-07-01T00:00:00.000Z"),
    salePrice: 1_250_000,
    borough: "Manhattan",
    block: "1515",
    lot: "1552",
    address: "120 East 87 Street",
    unit: "E4A",
  };
  assert.equal(saleFingerprint(input), saleFingerprint(input));
});

test("ZIP fallback inference is conservative and preserves tri-state identity", () => {
  assert.equal(normalizeZipCode(" 10977-1234 "), "10977");
  assert.equal(inferTriStateFromZip("10977"), "NY");
  assert.equal(inferTriStateFromZip("07030"), "NJ");
  assert.equal(inferTriStateFromZip("06901"), "CT");
  assert.equal(inferTriStateFromZip("94105"), null);
});

test("production writes require an explicit confirmation and recent backup", () => {
  const original = {
    D1_DATABASE_ID: process.env.D1_DATABASE_ID,
    DATABASE_ENV: process.env.DATABASE_ENV,
    CONFIRM_PRODUCTION_WRITE: process.env.CONFIRM_PRODUCTION_WRITE,
    BACKUP_VERIFIED_AT: process.env.BACKUP_VERIFIED_AT,
  };

  try {
    process.env.D1_DATABASE_ID = "test-d1-database";
    process.env.DATABASE_ENV = "production";
    delete process.env.CONFIRM_PRODUCTION_WRITE;
    delete process.env.BACKUP_VERIFIED_AT;
    assert.throws(() => assertDatabaseWriteAllowed(true), /Production write blocked/);

    process.env.CONFIRM_PRODUCTION_WRITE = "YES";
    process.env.BACKUP_VERIFIED_AT = new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString();
    assert.throws(() => assertDatabaseWriteAllowed(true), /no more than 24 hours old/);

    process.env.BACKUP_VERIFIED_AT = new Date().toISOString();
    assert.doesNotThrow(() => assertDatabaseWriteAllowed(true));
  } finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});

test("approved refresh path cannot import the generated-data aggregate builder", () => {
  const source = readFileSync(new URL("../refresh-live-data.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /productionDataSync|create-comps|server\/seed/);
  assert.match(source, /--recompute is disabled/);
});

test("the schema push command is protected by the database write gate", () => {
  const packageJson = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { scripts: Record<string, string> };
  assert.match(packageJson.scripts["db:push"], /database-write-gate/);
});

test("the application shell provides shared tooltip context and a visible crash fallback", () => {
  const appSource = readFileSync(new URL("../../client/src/App.tsx", import.meta.url), "utf8");
  assert.match(appSource, /import \{ TooltipProvider \} from "@\/components\/ui\/tooltip"/);
  assert.match(appSource, /<TooltipProvider delayDuration=\{200\}>[\s\S]*<Router \/>[\s\S]*<\/TooltipProvider>/);
  assert.match(appSource, /class AppErrorBoundary/);
  assert.match(appSource, /This page could not load/);
});

test("manual dataset publication cannot leave a day-old browser API response", () => {
  const workerSource = readFileSync(new URL("../../server/worker.ts", import.meta.url), "utf8");
  const criticalPages = [
    "../../client/src/pages/UpAndComingZips.tsx",
    "../../client/src/pages/MarketExplorer.tsx",
    "../../client/src/pages/OpportunityScreener.tsx",
    "../../client/src/pages/InvestmentCalculator.tsx",
    "../../client/src/pages/Tools.tsx",
  ].map((path) => readFileSync(new URL(path, import.meta.url), "utf8"));
  assert.match(workerSource, /PUBLIC_CACHE_REVISION = publishedHomepageSnapshot\.datasetVersionId/);
  assert.match(workerSource, /const payload = await response\.arrayBuffer\(\)/);
  assert.match(workerSource, /payload\.slice\(0\)/);
  assert.doesNotMatch(workerSource, /cache\.put\(key, cacheable\.clone\(\)\)/);
  assert.match(workerSource, /max-age=0, must-revalidate, s-maxage=\$\{ttl\}/);
  assert.match(workerSource, /private, no-store, max-age=0, must-revalidate/);
  assert.doesNotMatch(workerSource, /trending-zips"\) return 900/);
  for (const pageSource of criticalPages) assert.match(pageSource, /cache: "no-store"/);
});

test("homepage statistics use published, precisely labeled counts behind the edge cache", () => {
  const homepage = readFileSync(new URL("../../client/src/pages/Landing.tsx", import.meta.url), "utf8");
  const storage = readFileSync(new URL("../../server/storage.ts", import.meta.url), "utf8");
  const snapshot = readFileSync(new URL("../../shared/publishedHomepageSnapshot.ts", import.meta.url), "utf8");
  const routes = readFileSync(new URL("../../server/routes.ts", import.meta.url), "utf8");
  const worker = readFileSync(new URL("../../server/worker.ts", import.meta.url), "utf8");
  const transport = readFileSync(new URL("../../client/src/lib/apiTransport.ts", import.meta.url), "utf8");

  assert.match(homepage, /queryKey: \["\/api\/stats\/homepage"\]/);
  assert.match(homepage, /Sale-Backed Units/);
  assert.match(homepage, /Published sale-backed units ranked by score/);
  assert.doesNotMatch(homepage, /Underpriced properties scored 70\+/);
  assert.match(homepage, /Recorded-Sale Rows/);
  assert.match(homepage, /Current market snapshot published/);
  assert.doesNotMatch(homepage, /304000|300K\+ NYC condo units with real transaction data/);
  assert.match(storage, /async getHomepageStats\(\)/);
  assert.match(storage, /published\.id === publishedHomepageSnapshot\.datasetVersionId/);
  assert.match(storage, /snapshotStatus: "last_known"/);
  assert.match(snapshot, /datasetVersionId: "[0-9a-f-]{36}"/);
  assert.match(storage, /const \[saleBackedUnits, .*\] = await Promise\.all\(\[/);
  assert.match(storage, /this\.getUnitCountForSitemapEligible\(\)/);
  assert.match(storage, /FROM current_market_snapshots/);
  assert.match(storage, /FROM source_catalog\s+WHERE active = 1 AND redistribution_status = 'approved'/);
  assert.match(routes, /app\.get\("\/api\/stats\/homepage"/);
  assert.match(worker, /if \(pathname === "\/api\/stats\/homepage"\) return 600/);
  assert.match(worker, /pathname === "\/api\/units\/top-opportunities"\)\s*\? lastKnownGoodKey/);
  assert.match(worker, /pathname\.startsWith\("\/api\/market\/"\) \|\| pathname === "\/api\/stats\/homepage"/);
  assert.match(transport, /"\/api\/stats\/homepage"/);
  assert.match(homepage, /Last verified market snapshot published/);
  assert.equal((homepage.match(/refetchInterval: \(query\) => query\.state\.status === "error" \? 30_000 : false/g) || []).length, 3);
});

test("HTML and public JSON have transport protections for zone-level rewriting", () => {
  const workerSource = readFileSync(new URL("../../server/worker.ts", import.meta.url), "utf8");
  const transportSource = readFileSync(new URL("../../client/src/lib/apiTransport.ts", import.meta.url), "utf8");
  assert.match(workerSource, /function protectDocumentResponse/);
  assert.match(workerSource, /cache-control[^\n]+no-transform/);
  assert.match(workerSource, /private, no-store, max-age=0, must-revalidate, no-transform/);
  assert.match(workerSource, /no-store, no-transform/);
  assert.match(workerSource, /public, max-age=60, stale-while-revalidate=300, no-transform/);
  assert.match(workerSource, /hostname === "realtorsdashboard\.com"/);
  assert.match(workerSource, /headers\.set\("alt-svc", "clear"\)/);
  assert.match(workerSource, /entityPage \|\| published \? "no-store, no-transform"/);
  assert.match(workerSource, /PUBLIC_SITE_ORIGINS/);
  assert.match(workerSource, /access-control-allow-origin/);
  assert.match(transportSource, /realtors-dashboard\.biser-d\.workers\.dev/);
  assert.match(transportSource, /credentials: "omit"/);
  assert.match(transportSource, /method !== "GET"/);
  assert.doesNotMatch(transportSource, /\/api\/auth/);
  assert.doesNotMatch(transportSource, /\/api\/stripe/);
});

test("published ranking retries transient failures without reloading the application", () => {
  const pageSource = readFileSync(new URL("../../client/src/pages/UpAndComingZips.tsx", import.meta.url), "utf8");
  assert.match(pageSource, /retry: 2/);
  assert.match(pageSource, /void refetch\(\)/);
  assert.doesNotMatch(pageSource, /window\.location\.reload\(\)/);
  assert.doesNotMatch(pageSource, /strong appreciation potential|better investment opportunities/);
});

test("homepage feeds distinguish loading, error, and empty states", () => {
  const pageSource = readFileSync(new URL("../../client/src/pages/Landing.tsx", import.meta.url), "utf8");
  assert.match(pageSource, /enabled: statsSection\.near/);
  assert.match(pageSource, /enabled: opportunitiesSection\.near/);
  assert.match(pageSource, /enabled: trendingSection\.near/);
  assert.match(pageSource, /rootMargin: "600px 0px"/);
  assert.match(pageSource, /!opportunitiesSection\.near && !topOpportunities/);
  assert.match(pageSource, /opportunitiesError/);
  assert.match(pageSource, /trendingError/);
  assert.match(pageSource, /retry: 2/g);
  assert.doesNotMatch(pageSource, /Loading opportunities\.\.\./);
  assert.doesNotMatch(pageSource, /No trending areas yet\./);
  assert.match(pageSource, /displayedTrend = area\.trend6m/);
});

test("shared data queries recover from transient edge and database failures", () => {
  const queryClient = readFileSync(new URL("../../client/src/lib/queryClient.ts", import.meta.url), "utf8");
  assert.match(queryClient, /staleTime: 60 \* 1000/);
  assert.match(queryClient, /refetchOnWindowFocus: true/);
  assert.match(queryClient, /refetchOnReconnect: true/);
  assert.match(queryClient, /error\.status === 429/);
  assert.match(queryClient, /error\.status >= 500/);
  assert.doesNotMatch(queryClient, /staleTime: Infinity/);
  assert.doesNotMatch(queryClient, /queries:[\s\S]{0,300}retry: false/);
});

test("critical research screens never present a service failure as zero data", () => {
  const screener = readFileSync(new URL("../../client/src/pages/OpportunityScreener.tsx", import.meta.url), "utf8");
  const neighborhood = readFileSync(new URL("../../client/src/pages/NeighborhoodReport.tsx", import.meta.url), "utf8");
  const tools = readFileSync(new URL("../../client/src/pages/Tools.tsx", import.meta.url), "utf8");
  assert.match(screener, /Unit opportunities are temporarily unavailable/);
  assert.match(screener, /Property results are temporarily unavailable/);
  assert.match(screener, /void refetchUnits\(\)/);
  assert.match(screener, /void refetchProperties\(\)/);
  assert.match(neighborhood, /This is not an empty-market result/);
  assert.match(neighborhood, /Retry report/);
  assert.match(neighborhood, /throwIfResNotOk/);
  assert.match(tools, /Retry snapshot/);
  const calculator = tools.slice(tools.indexOf("function PpsfCalculator("), tools.indexOf("function MomentumChecker("));
  assert.match(calculator, /parsedPrice \/ parsedSqft/);
  assert.doesNotMatch(calculator, /api\/market|medianPricePerSqft/);
  assert.match(tools, /Retry ranking/);
});

test("password reset failures reach a safe recovery screen", () => {
  const resetPage = readFileSync(new URL("../../client/src/pages/ResetPassword.tsx", import.meta.url), "utf8");
  const routes = readFileSync(new URL("../../server/routes.ts", import.meta.url), "utf8");
  assert.match(resetPage, /error instanceof ApiError/);
  assert.match(resetPage, /Link no longer active/);
  assert.doesNotMatch(resetPage, /if \(!response\.ok\)/);
  assert.match(routes, /await sendPasswordResetEmail\(user\.email, token\)/);
});

test("unit opportunity scoring uses bounded concurrency for database reads", () => {
  const storage = readFileSync(new URL("../../server/storage.ts", import.meta.url), "utf8");
  assert.match(storage, /const batchSize = 6/);
  assert.match(storage, /Promise\.all\(batch\.map\(evaluateUnit\)\)/);
  assert.match(storage, /results\.length < limit/);
});

test("deployed legacy table models remain safe before the additive migration", () => {
  for (const [tableName, table] of Object.entries({ properties, sales, marketAggregates, condoUnits, buildings })) {
    assert.equal("geographyId" in table, false, `${tableName} must not select migration-only columns before 0001 is applied`);
  }
  assert.equal("sourceFingerprint" in sales, false);
  assert.equal("publishedDatasetVersionId" in properties, false);
});

function sale(id: string, geographyId: string, date: string, price: number, propertyId = id): VerifiedSaleFact {
  return {
    id,
    geographyId,
    propertyId,
    salePrice: price,
    saleDate: new Date(date),
    sqft: 1_000,
    propertyType: "Condo",
    beds: 2,
    armsLength: true,
    packageSale: false,
    identityResolved: true,
    sourceId: "nyc-rolling-sales",
  };
}

test("market snapshots and rankings are deterministic and reject empty destinations", () => {
  const sales: VerifiedSaleFact[] = [];
  for (let index = 0; index < 6; index++) {
    sales.push(sale(`prior-${index}`, "zip:NY:10001", `2025-${String(index + 1).padStart(2, "0")}-15`, 500_000 + index * 10_000));
    sales.push(sale(`current-${index}`, "zip:NY:10001", `2025-${String(index + 7).padStart(2, "0")}-15`, 600_000 + index * 10_000));
  }
  const periodEnd = new Date("2026-01-01T00:00:00.000Z");
  const first = buildMarketSnapshots(sales, periodEnd);
  const second = buildMarketSnapshots([...sales].reverse(), periodEnd);
  assert.deepEqual(first, second);
  assert.equal(first.length, 1);
  assert.equal(first[0].transactionCount, 6);
  assert.ok((first[0].trendPercent || 0) > 0);

  const noDestination = buildRankings(first, new Map());
  assert.equal(noDestination[0].eligible, false);
  assert.deepEqual(noDestination[0].exclusionReasons, ["no_public_destination_properties"]);
  const eligible = buildRankings(first, new Map([["zip:NY:10001", 3]]));
  assert.equal(eligible[0].eligible, true);
  assert.equal(eligible[0].rank, 1);
});

test("comps are source-backed, same-geography, reproducible, and rule filtered", () => {
  const subject: PublicPropertyFact = { id: "subject", geographyId: "zip:NY:10001", propertyType: "Condo", beds: 2, sqft: 1_000, yearBuilt: 2000 };
  const sales = [
    sale("best", subject.geographyId, "2025-12-01", 650_000, "other-1"),
    { ...sale("package", subject.geographyId, "2025-11-01", 640_000, "other-2"), packageSale: true },
    sale("wrong-geo", "zip:NJ:07030", "2025-12-01", 620_000, "other-3"),
  ];
  const first = selectComparableSales(subject, sales, new Date("2026-01-01T00:00:00.000Z"));
  const second = selectComparableSales(subject, [...sales].reverse(), new Date("2026-01-01T00:00:00.000Z"));
  assert.deepEqual(first, second);
  assert.deepEqual(first.map((member) => member.saleId), ["best"]);
});

test("critical candidate quality failures always block publication", () => {
  const quality = validateCandidate({
    snapshots: [],
    rankings: [],
    contradictoryGeographyCount: 1,
    duplicateSourceRecordCount: 0,
    comparableSetCount: 0,
    sourceAgeDays: 46,
  });
  assert.equal(candidatePasses(quality), false);
  assert.ok(quality.some((result) => result.ruleId === "cross_geography_contradictions" && result.status === "fail"));
  assert.ok(quality.some((result) => result.ruleId === "comparable_sets_nonempty" && result.status === "fail"));
  assert.ok(quality.some((result) => result.ruleId === "source_freshness_days" && result.status === "fail"));
});

test("regional and listing sources remain fail-closed until rights and adapters are approved", () => {
  assert.doesNotThrow(() => assertSourceMayPublish(sourceById("nyc-rolling-sales")));
  assert.throws(() => assertSourceMayPublish(sourceById("nys-salesweb")), /not active|cannot publish/);
  assert.throws(() => assertSourceMayPublish(sourceById("licensed-reso")), /not active|cannot publish/);
});

test("atomic publication migration requires validation and preserves the prior version", () => {
  const migration = readFileSync(new URL("../../migrations/0001_versioned_data_platform.sql", import.meta.url), "utf8");
  assert.match(migration, /CREATE OR REPLACE FUNCTION publish_validated_dataset/);
  assert.match(migration, /candidate must be validated before publication/);
  assert.match(migration, /critical quality failures block publication/);
  assert.match(migration, /SET status = 'retired'/);
  assert.doesNotMatch(migration, /TRUNCATE/i);
});

test("marketing pages advertise working data interfaces and are canonical sitemap entries", async () => {
  const paths = ["/real-estate-api", "/real-estate-mcp", "/business", "/business/brokerages", "/business/proptech"];
  assert.deepEqual(marketingPages.map(page => page.path), paths);
  const locs = getStaticSitemapEntries().map(entry => entry.path);
  const titles = new Set(), descriptions = new Set();
  for (const path of paths) {
    const page = findDataMarketingPage(path)!;
    assert.equal(locs.filter(url => url === path).length, 1, path);
    assert.equal(findDataMarketingPage(path.toUpperCase() + "/"), page);
    const meta = dataMarketingMeta(page);
    const html = injectMetaTags(dataMarketingHtml(page), meta, "https://realtorsdashboard.com");
    assert.equal((html.match(/<h1(?:>|\s)/g) || []).length, 1, path);
    assert.ok(html.includes('<link rel="canonical" href="https://realtorsdashboard.com' + path + '"'), path);
    assert.ok(html.includes('"@type":"BreadcrumbList"'), path);
    assert.ok(html.includes('href="/contact"'), path);
    assert.ok(html.includes('href="/methodology/data-coverage"'), path);
    for (const relate of page.related) {
      assert.ok(paths.includes(relate), relate);
      assert.ok(html.includes('href="' + relate + '"'), relate);
    }
    for (const cta of [page.primary, page.secondary]) {
      if (cta.href.startsWith("#")) assert.ok(html.includes('id="' + cta.href.slice(1) + '"'), path + cta.href);
    }
    assert.doesNotMatch(html, /<script[^>]*\bsrc=/i);
    titles.add(meta.title);
    descriptions.add(meta.description);
  }
  assert.equal(titles.size, paths.length);
  assert.equal(descriptions.size, paths.length);
  const api = dataMarketingHtml(findDataMarketingPage("/real-estate-api")!);
  const mcp = dataMarketingHtml(findDataMarketingPage("/real-estate-mcp")!);
  assert.match(api, /\/api\/external\/housing-markets\/county\/48201/);
  assert.match(api, /x-api-key/);
  assert.match(api, /\/api\/external\/nyc\/sales\?zip=10021&amp;limit=1/);
  assert.match(api, /\/api\/external\/florida\/sales\?county=palm-beach&amp;zip=33411&amp;limit=1/);
  assert.match(mcp, /list_nyc_recorded_sales/);
  assert.match(mcp, /https:\/\/realtorsdashboard\.com\/mcp/);
  assert.equal(findDataMarketingPage("/business/unknown"), undefined);
});

test("published ZIP reports keep the same heading in live and fallback documents", async () => {
  const { zipReportCopy } = await import("../../shared/zipReportCopy");
  const { getPublishedPageFallback, publishedZipLinks } = await import("../../server/publishedSitemaps");
  for (const { path } of publishedZipLinks) {
    const { pathname, search } = new URL(path, "https://realtorsdashboard.com");
    const zip = pathname.split("/").pop()!;
    const copy = zipReportCopy(zip, { transactionCount: 10, medianPrice: 1992750 });
    const fallback = getPublishedPageFallback(pathname, search);
    assert.equal(fallback?.h1, copy.h1);
    assert.equal(fallback?.title, copy.title);
    assert.equal(fallback?.canonicalPath, path);
    for (const value of [copy.h1, copy.description, copy.title]) assert.equal(value.split(zip).length, 2);
    assert.ok(copy.description.includes("$1,992,750"));
    assert.ok(!fallback?.description.includes("$"));
  }
});

test("NYC sale titles keep the ZIP and the exact apartment identifier after page load", async () => {
  const { salePageCopy, unitSalePageCopy } = await import("../../shared/publishedSaleDescription");
  const unit = { buildingDisplayAddress: "368 CONVENT AVENUE", borough: "MANHATTAN", zipCode: "10031", unitDesignation: "2S" };
  const fromDisplay = unitSalePageCopy({ ...unit, unitDisplayAddress: "368 CONVENT AVENUE, Unit 2S" });
  assert.deepEqual(fromDisplay, unitSalePageCopy(unit));
  assert.equal(fromDisplay.title, "368 Convent Avenue, Unit 2S · 10031 | Realtors Dashboard");
  assert.equal(fromDisplay.h1, "368 Convent Avenue, Unit 2S");
  assert.match(fromDisplay.description, /Unit 2S, Manhattan 10031/);
  const property = salePageCopy("property", { address: "135 ST MARKS AVENUE", city: "Brooklyn", state: "NY", zipCode: "11238" });
  assert.equal(property.title, "135 St Marks Avenue · 11238 | Realtors Dashboard");
  assert.equal(property.h1, "135 St Marks Avenue");
  assert.match(property.description, /Brooklyn, NY 11238/);
  assert.equal(salePageCopy("property", { address: "1 MAIN STREET", unit: "PHB" }).h1, "1 Main Street, Apt PHB");
  assert.equal(salePageCopy("property", { address: "1 MAIN STREET", unit: "#2B" }).h1, "1 Main Street, #2B");
  assert.doesNotMatch(unitSalePageCopy({}).title, /null|undefined| · /);
});
