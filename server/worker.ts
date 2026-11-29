import { env as cloudflareEnv } from "cloudflare:workers";
import { httpServerHandler } from "cloudflare:node";
import { configureDatabase } from "./db";
import { apiCatalogResponse, appendApiDiscoveryLinks } from "./apiDiscovery";
import { handleMcpRequest, isMcpPath } from "./mcp";
import { generatedDocumentResponse, routeSpecificDocumentTemplate } from "./documentResponse";
import { dataMarketingHtml, findDataMarketingPage } from "./dataMarketingDocument";
import { floridaDocument, floridaSitemap, floridaSitemapPath, isFloridaDocument } from "./floridaDocuments";
import { publishedHomepageSnapshot } from "../shared/publishedHomepageSnapshot";
import { isTexasDocument, texasDocument, texasSitemapPath } from "./texasDocuments";
import { housingBrowseRedirect, housingDocument, isHousingDocument } from "./usHousingDocuments";
import { housingSearchPath, housingSitemapPath } from "./usHousingData";
import {
  getPublishedPageFallback, getSitemapXml, isRetiredPublishedPath, isSitemapPath, publishedCrawlLinks,
  publishedSalesForZip, publishedSitemap, publishedZipLinks,
} from "./publishedSitemaps";
import type { PageMeta } from "./seoMetaTags";
import { UsageQuota, configureQuotaNamespace } from "./quota";
import { handleDataPipelineQueue, type DataPipelineBindings, type PipelineQueueMessage } from "./dataPipelineWorkflow";

export { UsageQuota };
export { DataRefreshWorkflow } from "./dataPipelineWorkflow";

const bindings = cloudflareEnv as Env & { FL_SALES_DB?: D1Database };
configureQuotaNamespace(bindings.USAGE_QUOTA);
const databaseConfigured = Boolean(bindings.DB);
if (databaseConfigured) configureDatabase(bindings.DB);
const [{ createApp }, { configureCloudflareEmail }, { configureWorkersAI, isWorkersAIConfigured }, seo] = await Promise.all([
  import("./app"),
  import("./emailService"),
  import("./aiClient"),
  import("./seoMetaTags"),
]);

configureCloudflareEmail(bindings.EMAIL);
configureWorkersAI(bindings.AI);

const { httpServer } = await createApp({ runtime: "cloudflare", floridaDb: bindings.FL_SALES_DB });
const workerPort = 8787;
httpServer.listen(workerPort);
const expressHandler = httpServerHandler({ port: workerPort });
// A manual publication updates the homepage snapshot and invalidates public data caches.
const PUBLIC_CACHE_REVISION = publishedHomepageSnapshot.datasetVersionId;

function isBackendPath(pathname: string): boolean {
  return pathname.startsWith("/api/") || pathname === "/robots.txt" || pathname.startsWith("/sitemap");
}

const AI_CRAWLER_PATTERN = /(?:GPTBot|ChatGPT-User|OAI-SearchBot|ClaudeBot|Claude-User|Claude-SearchBot|CCBot|Google-Extended|PerplexityBot|Bytespider|Amazonbot)/i;
const PUBLIC_SITE_ORIGINS = new Set([
  "https://realtorsdashboard.com",
  "https://www.realtorsdashboard.com",
]);

function isPublicDataApiPath(pathname: string): boolean {
  return pathname === "/api/health"
    || pathname === "/api/stats/platform"
    || pathname === "/api/stats/homepage"
    || pathname === "/api/opportunities/top"
    || pathname === "/api/units/top-opportunities"
    || pathname.startsWith("/api/units/resolve/")
    || /^\/api\/units\/[^/]+\/(?:sales|opportunity)$/.test(pathname)
    || pathname.startsWith("/api/market/")
    || pathname.startsWith("/api/neighborhood/")
    || pathname === "/api/properties/area"
    || pathname === "/api/properties/screener"
    || pathname === "/api/search/geo"
    || pathname === "/api/search/unified"
    || pathname.startsWith("/api/buildings/")
    || pathname.startsWith("/api/browse/")
    || pathname.startsWith("/api/seo/")
    || pathname.startsWith("/api/property/resolve/")
    || pathname.startsWith("/api/calculator/property/")
    || pathname === "/api/products";
}

function publicDataCorsOrigin(request: Request, pathname: string): string | null {
  const url = new URL(request.url);
  const origin = request.headers.get("origin");
  if (!url.hostname.endsWith(".workers.dev") || !origin || !PUBLIC_SITE_ORIGINS.has(origin) || !isPublicDataApiPath(pathname)) {
    return null;
  }
  return origin;
}

function withPublicDataCors(response: Response, origin: string | null): Response {
  if (!origin) return response;
  const headers = new Headers(response.headers);
  headers.set("access-control-allow-origin", origin);
  headers.set("access-control-allow-methods", "GET, HEAD, OPTIONS");
  headers.set("access-control-allow-headers", "Content-Type");
  headers.append("vary", "Origin");
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function isBlockedApiCrawler(request: Request, pathname: string): boolean {
  if (!pathname.startsWith("/api/") || !AI_CRAWLER_PATTERN.test(request.headers.get("user-agent") || "")) {
    return false;
  }

  // Let a public page load its own JSON in AI-assisted browsers. Direct bot API
  // traffic has no same-origin browser context and remains blocked; all allowed
  // requests still pass through the Cloudflare rate limiters below.
  const requestOrigin = new URL(request.url).origin;
  const origin = request.headers.get("origin");
  const referer = request.headers.get("referer");
  const sameOriginBrowserRequest = request.headers.get("sec-fetch-site") === "same-origin"
    || origin === requestOrigin
    || Boolean(referer && (referer === requestOrigin || referer.startsWith(`${requestOrigin}/`)));
  return !sameOriginBrowserRequest;
}

function publicCacheTtl(pathname: string): number | null {
  if (pathname === "/api/stats/platform") return 600;
  if (pathname === "/api/stats/homepage") return 600;
  if (pathname === "/api/units/top-opportunities") return 300;
  if (pathname === "/api/products") return 600;
  if (pathname.startsWith("/api/market/") || pathname.startsWith("/api/browse/")) return 300;
  if (pathname.startsWith("/api/seo/narrative/")) return 3600;
  if (pathname === "/robots.txt") return 3600;
  return null;
}

async function hashRateKey(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function enforceBurstLimit(request: Request, env: Env, pathname: string): Promise<Response | null> {
  if (!pathname.startsWith("/api/") || pathname === "/api/health") return null;
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  let limiter = env.PUBLIC_RATE_LIMIT;
  let key = ip;

  if (pathname.startsWith("/api/search/")) limiter = env.SEARCH_RATE_LIMIT;
  else if (pathname.startsWith("/api/ai/") || pathname.startsWith("/api/units/") && pathname.endsWith("/insights")) limiter = env.AI_RATE_LIMIT;
  else if (pathname.startsWith("/api/auth/") && request.method !== "GET") limiter = env.AUTH_RATE_LIMIT;
  else if (pathname.startsWith("/api/external/")) {
    limiter = env.EXTERNAL_API_RATE_LIMIT;
    key = await hashRateKey(request.headers.get("x-api-key") || ip);
  }

  const outcome = await limiter.limit({ key });
  if (outcome.success) return null;
  return Response.json(
    { message: "Too many requests. Please wait and try again.", code: "burst_rate_limited" },
    { status: 429, headers: { "cache-control": "no-store", "retry-after": "60" } },
  );
}

function cacheKeyFor(request: Request): Request {
  const url = new URL(request.url);
  url.hash = "";
  const sorted = new URLSearchParams(Array.from(url.searchParams.entries()).sort(([a], [b]) => a.localeCompare(b)));
  sorted.set("__rd_cache_revision", PUBLIC_CACHE_REVISION);
  url.search = sorted.toString();
  return new Request(url.toString(), { method: "GET" });
}

function lastKnownGoodKey(request: Request): Request {
  const key = new URL(cacheKeyFor(request).url);
  key.searchParams.set("__rd_snapshot", "last-known-good");
  return new Request(key.toString(), { method: "GET" });
}

function clientApiHeaders(source: Headers): Headers {
  const headers = new Headers(source);
  // Keep dynamic JSON out of browser caches. Edge reuse is handled explicitly
  // through Cache API entries below and is unaffected by this client policy.
  // Keep an explicit no-transform directive as defense in depth for JSON.
  // The client also has a narrowly scoped read-only workers.dev fallback for
  // public data because Free-plan JavaScript Detections cannot be disabled.
  headers.set("cache-control", "private, no-store, max-age=0, must-revalidate, no-transform");
  return headers;
}

async function fetchBackendWithCache(
  request: Request,
  env: Env,
  ctx: ExecutionContext,
  pathname: string,
): Promise<Response> {
  // Only the anonymous, parameter-free NYC unit score is shared at the edge.
  const unitScore = request.method === "GET" && /^\/api\/units\/[1-5]\d{9}\/opportunity$/.test(pathname)
    && !new URL(request.url).search && !request.headers.has("cookie") && !request.headers.has("authorization");
  const ttl = unitScore ? 300 : publicCacheTtl(pathname);
  const cache = (caches as unknown as { default: Cache }).default;
  const key = request.method === "GET" && ttl ? cacheKeyFor(request) : null;
  const snapshotKey = key && (unitScore || pathname.startsWith("/api/market/") || pathname === "/api/stats/homepage" || pathname === "/api/units/top-opportunities")
    ? lastKnownGoodKey(request)
    : null;

  if (key) {
    const cached = await cache.match(key);
    if (cached) {
      const headers = clientApiHeaders(cached.headers);
      headers.set("x-rd-cache", "HIT");
      return new Response(cached.body, { status: cached.status, headers });
    }
  }

  const nodeRequest = request as Request<unknown, IncomingRequestCfProperties>;
  let response: Response;
  try {
    response = await expressHandler.fetch!(nodeRequest, env, ctx);
  } catch (error) {
    if (snapshotKey) {
      const snapshot = await cache.match(snapshotKey);
      if (snapshot) {
        const headers = clientApiHeaders(snapshot.headers);
        headers.set("x-rd-cache", "STALE-SNAPSHOT");
        headers.set("x-rd-match-mode", "stale_snapshot");
        headers.set("warning", '110 - "Serving last known good published snapshot"');
        console.error(JSON.stringify({ level: "error", event: "backend_snapshot_fallback", pathname, message: error instanceof Error ? error.message : String(error) }));
        if (new URL(request.url).searchParams.get("envelope") === "1" && (headers.get("content-type") || "").includes("application/json")) {
          const payload = await snapshot.clone().json() as Record<string, unknown>;
          payload.matchMode = "stale_snapshot";
          payload.fallbackReason = "The current data service is unavailable. This is the last known good published snapshot.";
          payload.warnings = [...(Array.isArray(payload.warnings) ? payload.warnings : []), "Serving a stale snapshot while the current data path recovers."];
          return Response.json(payload, { status: 200, headers });
        }
        return new Response(snapshot.body, { status: 200, headers });
      }
    }
    throw error;
  }
  if (snapshotKey && (unitScore ? response.status >= 500 : !response.ok)) {
    const snapshot = await cache.match(snapshotKey);
    if (snapshot) {
      const headers = clientApiHeaders(snapshot.headers);
      headers.set("x-rd-cache", "STALE-SNAPSHOT");
      headers.set("x-rd-match-mode", "stale_snapshot");
      headers.set("warning", '110 - "Serving last known good published snapshot"');
      if (new URL(request.url).searchParams.get("envelope") === "1" && (headers.get("content-type") || "").includes("application/json")) {
        const payload = await snapshot.clone().json() as Record<string, unknown>;
        const warnings = Array.isArray(payload.warnings) ? payload.warnings : [];
        payload.matchMode = "stale_snapshot";
        payload.fallbackReason = "The current data service is unavailable. This is the last known good published snapshot.";
        payload.warnings = [...warnings, "Serving a stale snapshot while the current data path recovers."];
        return Response.json(payload, { status: 200, headers });
      }
      return new Response(snapshot.body, { status: 200, headers });
    }
    // D1 can fail a point lookup on a cold cache. This public GET only reads
    // data. Give it one delayed retry when no earlier result can be served.
    if (unitScore && response.status === 500) {
      await response.body?.cancel();
      await new Promise(resolve => setTimeout(resolve, 300));
      response = await expressHandler.fetch!(nodeRequest, env, ctx);
    }
  }
  if (unitScore && snapshotKey && [401, 403, 404, 410].includes(response.status)) {
    await cache.delete(snapshotKey).catch(error => {
      console.error("Unable to evict the cached unit score", pathname, String(error));
    });
  }
  if (!key || !ttl || !response.ok || response.headers.has("set-cookie")) return response;
  if (unitScore && (response.status !== 200 || !response.headers.get("content-type")?.includes("application/json"))) return response;

  const headers = new Headers(response.headers);
  // Browser clients must revalidate after a manual dataset publication. The
  // Worker cache still absorbs repeated requests at the edge for `ttl` seconds.
  headers.set("cache-control", `public, max-age=0, must-revalidate, s-maxage=${ttl}, stale-while-revalidate=${ttl * 2}`);
  headers.set("x-rd-cache", "MISS");
  // Buffer once before writing multiple Cache API objects. Repeatedly teeing the
  // Node adapter's streaming body produced an intermittent one-byte truncation
  // on the custom-domain cache while the direct workers.dev cache stayed valid.
  const payload = await response.arrayBuffer();
  ctx.waitUntil(cache.put(key, new Response(payload.slice(0), {
    status: response.status,
    statusText: response.statusText,
    headers,
  })));
  if (snapshotKey) {
    const snapshotHeaders = new Headers(headers);
    snapshotHeaders.set("cache-control", unitScore ? "public, max-age=3600" : "public, max-age=604800");
    ctx.waitUntil(cache.put(snapshotKey, new Response(payload.slice(0), {
      status: response.status,
      statusText: response.statusText,
      headers: snapshotHeaders,
    })));
  }
  return new Response(payload, {
    status: response.status,
    statusText: response.statusText,
    headers: clientApiHeaders(headers),
  });
}

function isDocumentRequest(request: Request): boolean {
  if (request.method !== "GET" && request.method !== "HEAD") return false;
  const accept = request.headers.get("accept") || "";
  if (accept.includes("text/html")) return true;
  // Several crawlers and command-line clients request pages with */* (or no
  // Accept header). Keep their document response identical to browsers while
  // leaving fingerprinted assets and image files on the static-asset path.
  const pathname = new URL(request.url).pathname;
  return (accept === "" || accept.includes("*/*"))
    && !/\.[a-z0-9]{2,8}$/i.test(pathname);
}

function clearCachedHttp3Route(request: Request, headers: Headers): void {
  const hostname = new URL(request.url).hostname.toLowerCase();
  if (hostname === "realtorsdashboard.com" || hostname === "www.realtorsdashboard.com") {
    // HTTP/3 has been disabled for the production zone while a Chrome QUIC
    // stall is investigated. Browsers may retain the previous Alt-Svc route
    // for up to 24 hours, so explicitly evict that cached route on the next
    // successful document response (RFC 7838 section 3).
    headers.set("alt-svc", "clear");
  }
}

function protectDocumentResponse(request: Request, response: Response, cacheControl: string): Response {
  const headers = new Headers(response.headers);
  // Keep no-transform as defense in depth even though Free-plan JavaScript
  // Detections may still inject at the zone edge. Public-data transport has a
  // separate workers.dev fallback; auth, writes, and private APIs do not.
  headers.set("cache-control", `${cacheControl}, no-transform`);
  clearCachedHttp3Route(request, headers);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

// An isolate can serve the manually verified publication while D1 recovers.
// Unknown addresses still follow the eligibility and genuine 404/503 path.
let retryDocumentDatabaseAfter = 0;
async function resolveDocumentMeta(path: string, search: string, ctx: ExecutionContext) {
  const entityPage = seo.isDatabaseBackedPagePath(path);
  if (isRetiredPublishedPath(path)) return { metadata: null, entityPage, published: false, fallback: false };
  const fallback = getPublishedPageFallback(path, search);
  // Cache only the metadata from the shared publication, with no account or
  // request-header data. Keep a short TTL so eligibility changes take effect.
  const key = fallback && new Request(new URL(
    `/_rd-public-metadata/v2/${publishedSitemap.datasetVersionId}/${encodeURIComponent(fallback.canonicalPath)}`,
    "https://realtorsdashboard.com",
  ));
  const cache = (caches as unknown as { default: Cache }).default;
  if (key) {
    const hit = await cache.match(key).then((response) => response?.json<PageMeta>()).catch(() => undefined);
    if (hit) return { metadata: hit, entityPage, published: true, fallback: false };
  }
  if (fallback && Date.now() < retryDocumentDatabaseAfter) {
    return { metadata: fallback, entityPage, published: true, fallback: true };
  }
  try {
    const metadata = await seo.getMetaForUrl(path + search);
    if (metadata && key && metadata.canonicalPath === fallback?.canonicalPath && !metadata.robots) {
      ctx.waitUntil(cache.put(key, Response.json(metadata, {
        headers: { "cache-control": "public, max-age=300" },
      })).catch(() => {}));
    }
    return { metadata, entityPage, published: Boolean(key), fallback: false };
  } catch (error) {
    if (String(error).includes("D1 DB is overloaded")) retryDocumentDatabaseAfter = Date.now() + 15_000;
    if (!fallback) throw error;
    return { metadata: fallback, entityPage, published: true, fallback: true };
  }
}

async function serveDocument(request: Request, ctx: ExecutionContext): Promise<Response> {
  const head = request.method === "HEAD";
  const url = new URL(request.url);
  const pathname = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, "") : url.pathname;

  try {
    const assetResponse = await bindings.ASSETS.fetch(head ? new Request(request, { method: "GET" }) : request);
    if (!assetResponse.ok) {
      const response = protectDocumentResponse(request, assetResponse, "public, max-age=0, must-revalidate");
      if (!head) return response;
      await response.body?.cancel();
      return new Response(null, response);
    }
    const template = await assetResponse.text();
    // The homepage module is a useful preload only on the public landing URL.
    // Keep other routes from spending bandwidth on a page they will not show.
    const html = routeSpecificDocumentTemplate(template, pathname);
    const { metadata, entityPage, published, fallback } = await resolveDocumentMeta(pathname, url.search, ctx);
    const headers = new Headers(assetResponse.headers);
    headers.set("content-type", "text/html; charset=utf-8");
    clearCachedHttp3Route(request, headers);
    if (!metadata) {
      headers.set("cache-control", "no-store, no-transform");
      headers.set("x-robots-tag", "noindex, follow, noarchive");
      return generatedDocumentResponse(request,
        '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
        '<title>Page not found | Realtors Dashboard</title><main><h1>Page not found</h1>' +
        '<p>This address has no published page.</p><p><a href="/browse/ny">Browse published NYC ZIP reports</a></p>' +
        '<p><a href="/">Return to Realtors Dashboard</a></p></main></html>',
        404, headers);
    }

    const canonicalPathname = metadata.canonicalPath.split("?")[0];
    const needsZipCanonical = metadata.canonicalPath.endsWith("?geoType=zip") && !url.searchParams.has("geoType");
    if (canonicalPathname !== url.pathname || needsZipCanonical || url.hostname === "www.realtorsdashboard.com") {
      const canonicalUrl = new URL(metadata.canonicalPath, "https://realtorsdashboard.com");
      if (!metadata.canonicalPath.includes("?") && url.search) canonicalUrl.search = url.search;
      return Response.redirect(canonicalUrl.toString(), 301);
    }

    // Avoid speculative entity document fetches while retaining short caching
    // for static marketing pages. Public metadata has its own internal cache.
    headers.set(
      "cache-control",
      entityPage || published ? "no-store, no-transform" : "public, max-age=60, stale-while-revalidate=300, no-transform",
    );
    if (fallback) headers.set("x-rd-entity-data", "published-snapshot");
    headers.set("vary", "Accept, Accept-Encoding");
    headers.set("x-content-type-options", "nosniff");
    headers.set("referrer-policy", "strict-origin-when-cross-origin");
    if (metadata.robots) headers.set("x-robots-tag", metadata.robots);
    appendApiDiscoveryLinks(headers);
    return generatedDocumentResponse(
      request,
      seo.injectMetaTags(html, {
        ...metadata,
        deferInteractiveData: fallback,
        bodyHtml: (metadata.bodyHtml ?? "") + publishedCrawlLinks(canonicalPathname),
      }, "https://realtorsdashboard.com"),
      assetResponse.status,
      headers,
    );
  } catch (error) {
    console.error(JSON.stringify({ level: "error", source: "seo", message: error instanceof Error ? error.message : String(error), timestamp: new Date().toISOString() }));
    return new Response(head ? null : "Page temporarily unavailable. Please try again later.", {
      status: 503,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store, no-transform",
        "retry-after": "120",
      },
    });
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (isMcpPath(url.pathname)) {
      return handleMcpRequest(request, env, ctx, async (browserRequest) => {
        const headers = new Headers();
        const cookie = browserRequest.headers.get("Cookie");
        if (cookie) headers.set("Cookie", cookie);
        return fetchBackendWithCache(new Request(new URL("/api/auth/user", url), { method: "HEAD", headers }), env, ctx, "/api/auth/user");
      });
    }
    const corsOrigin = publicDataCorsOrigin(request, url.pathname);
    const isRead = request.method === "GET" || request.method === "HEAD";
    const marketing = isRead && findDataMarketingPage(url.pathname);
    if (marketing) {
      const canonical = new URL(marketing.path, "https://realtorsdashboard.com");
      if (url.pathname !== marketing.path || url.hostname === "www.realtorsdashboard.com") {
        canonical.search = url.search;
        return Response.redirect(canonical.href, 301);
      }
      const headers = new Headers({
        "content-type": "text/html; charset=utf-8",
        "cache-control": "public, max-age=300, no-transform",
        "x-content-type-options": "nosniff",
        "referrer-policy": "strict-origin-when-cross-origin",
      });
      clearCachedHttp3Route(request, headers);
      appendApiDiscoveryLinks(headers, true);
      const html = request.method === "HEAD" ? "" : seo.injectMetaTags(
        dataMarketingHtml(marketing), seo.dataMarketingMeta(marketing), canonical.origin,
      );
      return generatedDocumentResponse(request, html, 200, headers);
    }

    const floridaDb = bindings.FL_SALES_DB;

    if (floridaDb && isRead && /^\/browse\/fl\/?$/i.test(url.pathname)) {
      return Response.redirect("https://realtorsdashboard.com/florida" + url.search, 301);
    }

    if (isRead && /^\/browse\/tx\/?$/i.test(url.pathname)) {
      return Response.redirect("https://realtorsdashboard.com/texas" + url.search, 301);
    }

    const browseAlias = isRead && housingBrowseRedirect(url.pathname);
    if (browseAlias) return Response.redirect("https://realtorsdashboard.com" + browseAlias + url.search, 301);

    const texasPath = isTexasDocument(url.pathname);
    const housingPath = isHousingDocument(url.pathname);
    if (isRead && (texasPath || housingPath || isFloridaDocument(url.pathname))) {
      const limiter = url.search || url.pathname.toLowerCase().replace(/\/+$/, "") === housingSearchPath
        ? env.SEARCH_RATE_LIMIT : env.PUBLIC_RATE_LIMIT;
      const limited = await limiter.limit({ key: request.headers.get("cf-connecting-ip") || "unknown" });
      if (!limited.success) return new Response(request.method === "HEAD" ? null : "Too many requests. Please try again shortly.", {
        status: 429, headers: { "cache-control": "no-store", "retry-after": "60" },
      });
      if (housingPath) return housingDocument(request);
      return texasPath ? texasDocument(request) : floridaDocument(request, floridaDb);
    }

    if (url.pathname === "/.well-known/api-catalog") return apiCatalogResponse(request);
    if (isSitemapPath(url.pathname) && isRead) {
      let xml = getSitemapXml(url.pathname);
      if (floridaDb && url.pathname === "/sitemap.xml" && xml) {
        // The binding is deployed only after the replacement Florida database
        // is verified and activated. The main sitemap is independent of D1.
        xml = xml.replace("</sitemapindex>",
          "  <sitemap><loc>https://realtorsdashboard.com" + floridaSitemapPath + "</loc></sitemap>\n</sitemapindex>");
      } else if (floridaDb && url.pathname === floridaSitemapPath) {
        try {
          xml = (await floridaSitemap(floridaDb)) ?? undefined;
        } catch (error) {
          console.error("Florida sitemap unavailable", error instanceof Error ? error.message : String(error));
          return new Response(request.method === "HEAD" ? null : "Florida sitemap temporarily unavailable", {
            status: 503, headers: { "cache-control": "no-store", "retry-after": "120" },
          });
        }
      }
      if (!xml) return new Response("Sitemap not found", { status: 404 });
      return new Response(request.method === "HEAD" ? null : xml, {
        headers: {
          "content-type": "application/xml; charset=utf-8",
          "cache-control": "public, max-age=300, no-transform",
          ...(![floridaSitemapPath, texasSitemapPath, housingSitemapPath].includes(url.pathname) && { "x-rd-dataset-version": publishedSitemap.datasetVersionId }),
        },
      });
    }

    if (request.method === "OPTIONS" && corsOrigin) {
      return withPublicDataCors(new Response(null, { status: 204 }), corsOrigin);
    }

    if (url.pathname === "/api/health") {
      return withPublicDataCors(Response.json({
        ok: true,
        runtime: "cloudflare-workers",
        databaseBackend: "d1",
        databaseConfigured,
        emailConfigured: Boolean(bindings.EMAIL),
        aiConfigured: isWorkersAIConfigured(),
      }), corsOrigin);
    }

    if (isBackendPath(url.pathname)) {
      if (isBlockedApiCrawler(request, url.pathname)) {
        return Response.json(
          { message: "Automated crawler access to API routes is not permitted." },
          { status: 403, headers: { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" } },
        );
      }
      const rateLimited = await enforceBurstLimit(request, env, url.pathname);
      if (rateLimited) return rateLimited;
      if (request.method === "GET" && url.pathname === "/api/browse/published-zips") {
        return withPublicDataCors(Response.json(publishedZipLinks, {
          headers: { "cache-control": "public, max-age=60, no-transform" },
        }), corsOrigin);
      }
      const publishedSales = /^\/api\/browse\/published-sales\/([0-9]{5})$/.exec(url.pathname);
      if (request.method === "GET" && publishedSales) {
        return withPublicDataCors(Response.json(publishedSalesForZip(publishedSales[1]), {
          headers: { "cache-control": "public, max-age=60, no-transform" },
        }), corsOrigin);
      }
      if (!databaseConfigured) {
        return Response.json(
          { message: "Database is not configured yet" },
          { status: 503, headers: { "cache-control": "no-store" } },
        );
      }
      if (!expressHandler.fetch) {
        return Response.json({ message: "Express adapter is unavailable" }, { status: 500 });
      }
      const response = await fetchBackendWithCache(request, env, ctx, url.pathname);
      if (url.pathname.startsWith("/api/external/")) {
        const headers = new Headers(response.headers);
        appendApiDiscoveryLinks(headers, true);
        return withPublicDataCors(new Response(response.body, {
          status: response.status,
          statusText: response.statusText,
          headers,
        }), corsOrigin);
      }
      return withPublicDataCors(response, corsOrigin);
    }

    if (isDocumentRequest(request)) return serveDocument(request, ctx);
    return bindings.ASSETS.fetch(request);
  },
  async queue(batch: MessageBatch<unknown>, env: Env): Promise<void> {
    await handleDataPipelineQueue(batch as MessageBatch<PipelineQueueMessage>, env as unknown as DataPipelineBindings);
  },
} satisfies ExportedHandler<Env>;
