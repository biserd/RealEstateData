import { sql } from "drizzle-orm";
import { percentile, roundedInteger } from "../shared/sqliteAnalytics";
import { db } from "./db";

export async function getZipPriceHistory(geoId: string) {
  const yearly = await db.execute(sql`
    WITH eligible AS (
      SELECT CAST(strftime('%Y', s.sale_date) AS INTEGER) AS year, s.sale_price, p.sqft
      FROM sales s
      JOIN properties p ON s.property_id = p.id
      WHERE p.zip_code = ${geoId}
        AND s.sale_price BETWEEN 50000 AND 50000000
        AND s.sale_date >= '2010-01-01'
    )
    SELECT year,
      (SELECT ${percentile(sql`sale_price`, 0.5)} FROM eligible) AS pooled_median,
      CAST(COUNT(*) AS INTEGER) AS sale_count,
      ${roundedInteger(percentile(sql`sale_price`, 0.5))} AS median_price,
      CAST(ROUND(AVG(sale_price)) AS INTEGER) AS avg_price,
      ${roundedInteger(percentile(sql`sale_price`, 0.25))} AS p25_price,
      ${roundedInteger(percentile(sql`sale_price`, 0.75))} AS p75_price,
      CAST(MIN(sale_price) AS INTEGER) AS min_price,
      CAST(MAX(sale_price) AS INTEGER) AS max_price,
      CAST(${percentile(sql`(CAST(sale_price AS REAL) / NULLIF(sqft, 0))`, 0.5, sql`sqft > 0`)} AS REAL) AS median_ppsf
    FROM eligible
    GROUP BY year
    ORDER BY year ASC
  `);

  const rows = yearly.rows as any[];
  const years = rows.map((r) => ({
    year: Number(r.year),
    saleCount: Number(r.sale_count),
    medianPrice: r.median_price ? Number(r.median_price) : null,
    avgPrice: r.avg_price ? Number(r.avg_price) : null,
    p25Price: r.p25_price ? Number(r.p25_price) : null,
    p75Price: r.p75_price ? Number(r.p75_price) : null,
    minPrice: r.min_price ? Number(r.min_price) : null,
    maxPrice: r.max_price ? Number(r.max_price) : null,
    medianPpsf: r.median_ppsf ? Number(r.median_ppsf) : null,
    yoyPct: null as number | null,
  }));

  for (let i = 1; i < years.length; i++) {
    const prev = years[i - 1].medianPrice;
    const cur = years[i].medianPrice;
    if (prev && cur && years[i].year === years[i - 1].year + 1) {
      years[i].yoyPct = ((cur - prev) / prev) * 100;
    }
  }

  const totalSales = years.reduce((s, y) => s + y.saleCount, 0);
  // Every sale has equal weight even when some years have fewer sales.
  const allTimeMedian = rows[0]?.pooled_median == null ? null : Number(rows[0].pooled_median);
  const latest = years.length ? years[years.length - 1] : null;
  const fiveYearsAgo = years.find((y) => latest && y.year === latest.year - 5);
  const fiveYearChangePct = latest && latest.medianPrice && fiveYearsAgo?.medianPrice
    ? ((latest.medianPrice - fiveYearsAgo.medianPrice) / fiveYearsAgo.medianPrice) * 100
    : null;

  const summary = years.length
    ? {
        totalSales,
        allTimeMedian,
        latestYear: latest?.year ?? null,
        latestYearMedian: latest?.medianPrice ?? null,
        latestYearCount: latest?.saleCount ?? null,
        latestYoyPct: latest?.yoyPct ?? null,
        fiveYearChangePct,
        firstYear: years[0]?.year ?? null,
      }
    : null;

  return { years, summary };
}
