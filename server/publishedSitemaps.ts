import { zipReportCopy } from "../shared/zipReportCopy";
import { publishedSaleDescription } from "../shared/publishedSaleDescription";
import snapshotData from "./publishedSitemapSnapshot.json";
import { getStaticSitemapEntries, type PageMeta } from "./seoMetaTags";
import { escapeSitemapXml, SITEMAP_ORIGIN, SITEMAP_PAGE_SIZE, type SitemapRecord, type SitemapSnapshot } from "./sitemapSnapshot";
import type { PublishedSaleLink, PublishedZipLink } from "../shared/publishedMarketLinks";
import { texasSitemapEntries, texasSitemapPath } from "./texasDocuments";
import { housingSitemapEntries, housingSitemapPath } from "./usHousingData";
import { localHousingSitemapEntries } from "./usHousingSearch";

export const publishedSitemap = snapshotData as SitemapSnapshot;
// These retired slugs failed the public eligibility check for this
// publication. Re-evaluate them against D1 after the next snapshot update.
const retiredUnitsByPublication = new Map([
  ["8841c249-c675-4ff8-8fb5-f8c0c8b9b59b", new Set([
    "/unit/97-25-64th-avenue-unit-e05-queens-020901277",
    "/unit/63-60-102-street-unit-c4-queens-021121022",
    "/unit/65-50-austin-street-unit-7h-queens-031041256",
  ])],
]);
const namespace = "http://www.sitemaps.org/schemas/sitemap/0.9";
const publishedDate = publishedSitemap.publishedAt.slice(0, 10);
const zipReportUpdatedAt = "2026-12-18";
const saleRecordUpdatedAt = "2026-11-27";
type Entry = { path: string; lastmod: string };
const sections = new Map<string, Entry[]>();
sections.set("/sitemap-static.xml", getStaticSitemapEntries());
sections.set(texasSitemapPath, texasSitemapEntries);
sections.set(housingSitemapPath, [...housingSitemapEntries, ...localHousingSitemapEntries]);
const entriesByPath = new Map<string, SitemapRecord>();

function addSection(path: string, records: SitemapRecord[]) {
  if (!records.length) return;
  sections.set(path, records.map(([path, lastmod]) => {
    const updated = /^\/(?:unit|properties)\//.test(path) ? saleRecordUpdatedAt
      : path === "/browse/ny" ? "2026-11-30"
      : path.startsWith("/neighborhood/") ? zipReportUpdatedAt : lastmod;
    return { path, lastmod: lastmod > updated ? lastmod : updated };
  }));
  for (const record of records) entriesByPath.set(record[0], record);
}

for (const [kind, records] of [["properties", publishedSitemap.properties], ["units", publishedSitemap.units]] as const) {
  for (let offset = 0; offset < records.length; offset += SITEMAP_PAGE_SIZE) {
    addSection(`/sitemap-${kind}-${offset / SITEMAP_PAGE_SIZE + 1}.xml`, records.slice(offset, offset + SITEMAP_PAGE_SIZE));
  }
}
addSection("/sitemap-browse.xml", publishedSitemap.browse);
addSection("/sitemap-neighborhoods.xml", publishedSitemap.neighborhoods);

function xml(root: "sitemapindex" | "urlset", item: "sitemap" | "url", entries: Entry[]) {
  return `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="${namespace}">\n` +
    entries.map(({ path, lastmod }) =>
      `  <${item}><loc>${escapeSitemapXml(SITEMAP_ORIGIN + path)}</loc><lastmod>${lastmod}</lastmod></${item}>`
    ).join("\n") + `\n</${root}>\n`;
}

export function isSitemapPath(path: string) {
  return /^\/sitemap(?:-[^/]+)?\.xml$/.test(path);
}

const index = xml("sitemapindex", "sitemap", [...sections].map(([path, entries]) => ({
  path, lastmod: entries.reduce((latest, entry) => entry.lastmod > latest ? entry.lastmod : latest, publishedDate),
})));
const sectionXml = new Map<string, string>();

const neighborhoodPath = /^\/neighborhood\/([0-9]{5})$/;
const labelZip = /, ([0-9]{5})$/;
const recordsByZip = new Map<string, PublishedSaleLink[]>();
const price = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD", maximumFractionDigits: 0,
});

for (const [path, , label, salePrice, saleDate] of [...publishedSitemap.properties, ...publishedSitemap.units]) {
  const zip = label.match(labelZip)?.[1];
  if (!zip || !salePrice || !saleDate || !entriesByPath.has(`/neighborhood/${zip}?geoType=zip`)) continue;
  let records = recordsByZip.get(zip);
  if (!records) recordsByZip.set(zip, records = []);
  records.push({ path, label, price: salePrice, date: saleDate });
}
for (const records of recordsByZip.values()) {
  records.sort((a, b) => b.date.localeCompare(a.date) || a.path.localeCompare(b.path));
}

export const publishedZipLinks: PublishedZipLink[] = publishedSitemap.neighborhoods.map(([path, , label]) => ({ path, label }));

export function publishedSalesForZip(zip: string): PublishedSaleLink[] {
  return recordsByZip.get(zip) ?? [];
}

export function publishedCrawlLinks(path: string): string {
  if (path === "/browse/ny") {
    const markets = publishedZipLinks.map(({ path, label }) =>
      `<li><a href="${escapeSitemapXml(path)}">${escapeSitemapXml(label)}</a></li>`,
    ).join("");
    return '<section><h2>Look up NYC property sales records</h2>' +
      '<p><a href="/#nyc-property-search">Search by NYC address or ZIP</a> to find a published property or condo unit and open its recorded sale history. ' +
      'Use the <a href="https://www.nyc.gov/site/finance/property/acris.page">NYC ACRIS search</a> for official deed documents.</p>' +
      '<p><a href="/guides/nyc-condo-market-2026">See recorded condo prices by ZIP</a> or <a href="/real-estate-api#recorded-sale-examples">query NYC sale records through the API</a>.</p></section>' +
      `<section><h2>Published NYC ZIP reports</h2><ul>${markets}</ul></section>`;
  }
  const zip = neighborhoodPath.exec(path)?.[1];
  const records = zip ? publishedSalesForZip(zip) : [];
  if (!records.length) return "";
  const rows = (sales: PublishedSaleLink[]) => sales.map((sale) =>
    `<li><a href="${escapeSitemapXml(sale.path)}">${escapeSitemapXml(sale.label)}</a> · ${price.format(sale.price)} · ${escapeSitemapXml(sale.date)}</li>`,
  ).join("");
  return `<section><h2>Published sales in ZIP ${zip}</h2><p>Most recent verified sale per property or condo unit.</p>` +
    `<ul>${rows(records.slice(0, 12))}</ul>` +
    (records.length > 12 ? `<details><summary>Show ${records.length - 12} more records</summary><ul>${rows(records.slice(12))}</ul></details>` : "") +
    '<p><a href="/browse/ny">Browse all published NYC ZIP reports</a></p></section>';
}

export function getSitemapXml(path: string): string | undefined {
  if (path === "/sitemap.xml") return index;
  const cached = sectionXml.get(path);
  if (cached) return cached;
  const section = sections.get(path);
  if (!section) return;
  const content = xml("urlset", "url", section);
  sectionXml.set(path, content);
  return content;
}

export function isRetiredPublishedPath(path: string): boolean {
  return !entriesByPath.has(path) && (retiredUnitsByPublication.get(publishedSitemap.datasetVersionId)?.has(path) ?? false);
}

export function getPublishedPageFallback(pathname: string, search: string): PageMeta | undefined {
  const neighborhood = pathname.startsWith("/neighborhood/");
  if (neighborhood && (new URLSearchParams(search).get("geoType") ?? "zip") !== "zip") return;
  const record = entriesByPath.get(pathname + (neighborhood ? "?geoType=zip" : ""));
  if (!record) return;
  const [path, , label, salePrice, saleDate] = record;
  const reportZip = neighborhoodPath.exec(pathname)?.[1];
  if (reportZip) {
    return {
      ...zipReportCopy(reportZip),
      canonicalPath: path,
      ogType: "website",
      bodyHtml: `<p>${escapeSitemapXml(label)}. NYC public records published ${publishedDate}. ` +
        '<a href="/methodology/data-coverage">Data coverage and sources</a></p>',
    };
  }
  const zip = label.match(labelZip)?.[1];
  const zipReport = zip && `/neighborhood/${zip}?geoType=zip`;
  const related = zip && salePrice && saleDate
    ? publishedSalesForZip(zip).slice(0, 5).filter(other => other.path !== path).slice(0, 4)
    : [];
  const sale = salePrice && saleDate
    ? `A verified sale was recorded for ${price.format(salePrice)} on ${saleDate}.`
    : "Explore published NYC property records and recorded sales for this area.";
  return {
    title: `${label} | Realtors Dashboard`,
    h1: label,
    description: publishedSaleDescription(path.startsWith("/unit/") ? "unit" : "property", label),
    canonicalPath: path,
    lastTransfer: salePrice && saleDate ? { salePrice, saleDate } : undefined,
    ogType: "website",
    bodyHtml: `<p>${escapeSitemapXml(sale)}</p><p>NYC public records, published ${publishedDate}. ` +
      `<a href="/methodology/data-coverage">Data coverage and sources</a></p>` +
      (zipReport && entriesByPath.has(zipReport)
        ? `<p><a href="${zipReport}">More published sales in ZIP ${zip}</a></p>` : "") +
      (related.length ? `<section><h2>Other recorded sales in ZIP ${zip}</h2><ul>` +
        related.map(other => `<li><a href="${escapeSitemapXml(other.path)}">${escapeSitemapXml(other.label)}</a> · ${price.format(other.price)} · ${escapeSitemapXml(other.date)}</li>`).join("") +
        "</ul></section>" : ""),
  };
}
