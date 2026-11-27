import { percentile, roundedInteger, mostFrequent } from "../shared/sqliteAnalytics";
import { eq, and, desc, gte, lte, sql, or, like, isNotNull } from "drizzle-orm";
import { d1InArray as inArray } from "./d1Writes";
import { db } from "./db";
import {
  users,
  properties,
  sales,
  marketAggregates,
  coverageMatrix,
  watchlists,
  watchlistProperties,
  alerts,
  notifications,
  comps,
  dataSources,
  aiChats,
  apiKeys,
  propertySignalSummary,
  savedSearches,
  propertyChanges,
  savedSearchNotifications,
  condoUnits,
  buildings,
  type User,
  type InsertUser,
  type Property,
  type InsertProperty,
  type Sale,
  type InsertSale,
  type MarketAggregate,
  type InsertMarketAggregate,
  type CoverageMatrix,
  type InsertCoverageMatrix,
  type Watchlist,
  type InsertWatchlist,
  type WatchlistProperty,
  type InsertWatchlistProperty,
  type Alert,
  type InsertAlert,
  type Notification,
  type InsertNotification,
  type Comp,
  type InsertComp,
  type DataSource,
  type InsertDataSource,
  type AiChat,
  type InsertAiChat,
  type ApiKey,
  type InsertApiKey,
  type ScreenerFilters,
  type UpAndComingZip,
  type PropertySignalSummary,
  type InsertPropertySignalSummary,
  type SavedSearch,
  type InsertSavedSearch,
  type PropertyChange,
  type InsertPropertyChange,
  type SavedSearchNotification,
  type InsertSavedSearchNotification,
  type Building,
  type InsertBuilding,
} from "@shared/schema";
import { inferTriStateFromZip } from "@shared/triStateGeography";
import { publicPropertyPageSql, publicRecordedSaleSql, publicUnitPageSql } from "./publicPageEligibility";
import type { HomepageStats } from "../shared/homepageStats";
import { publishedHomepageSnapshot } from "../shared/publishedHomepageSnapshot";

// A property is public only when it has enough real, traceable source data to
// support a detail page. This intentionally excludes the legacy randomly
// generated NJ/CT demo rows (no parcel key, no matched source record, and no
// source-backed sale) without deleting anything from the database.
function publicPropertyPredicate() {
  return publicPropertyPageSql("properties");
}

function publicOpportunityPropertyPredicate() {
  return sql`
    ${publicPropertyPredicate()}
    AND ${properties.sqft} IS NOT NULL
    AND ${properties.sqft} >= 100
    AND (
      ${properties.propertyType} != 'Condo'
      OR ${properties.sqft} <= 6000
    )
    AND (
      ${properties.pricePerSqft} >= 50
      OR (
        ${properties.pricePerSqft} IS NULL
        AND (CAST(${properties.estimatedValue} AS REAL) / NULLIF(${properties.sqft}, 0)) >= 50
      )
    )
  `;
}

function isMissingVersionedSchema(error: unknown): boolean {
  return error instanceof Error && /current_(published_dataset|market_snapshots|ranking_snapshots)|does not exist/i.test(error.message);
}

type VersionedMarketAggregate = MarketAggregate & {
  geographyId: string;
  publishedDatasetVersionId: string;
};

export async function publishedMarketAggregates(geoType: string, geoId: string): Promise<VersionedMarketAggregate[] | null> {
  try {
    const published = await db.execute(sql`SELECT id FROM current_published_dataset LIMIT 1`);
    if (published.rows.length === 0) return null;
    if (geoType === "state") {
      const result = await db.execute(sql`
        SELECT
          ${`state-v2-${geoId}`} AS id,
          ${geoId} AS geo_id,
          ${geoId === "NY" ? "New York" : geoId === "NJ" ? "New Jersey" : geoId === "CT" ? "Connecticut" : geoId} AS geo_name,
          ${geoId} AS state,
          ${roundedInteger(percentile(sql`snapshot.median_price`, 0.5))} AS median_price,
          CAST(${percentile(sql`snapshot.median_price_per_sqft`, 0.5)} AS REAL) AS median_price_per_sqft,
          ${roundedInteger(percentile(sql`snapshot.p25_price`, 0.5))} AS p25_price,
          ${roundedInteger(percentile(sql`snapshot.p75_price`, 0.5))} AS p75_price,
          CAST(sum(snapshot.transaction_count) AS INTEGER) AS transaction_count,
          CAST(${percentile(sql`snapshot.trend_percent`, 0.5)} AS REAL) AS trend_percent,
          max(snapshot.computed_at) AS computed_at,
          max(snapshot.dataset_version_id) AS dataset_version_id
        FROM current_market_snapshots snapshot
        JOIN canonical_geographies geography ON geography.id = snapshot.geography_id
        WHERE geography.state = ${geoId} AND geography.type = 'zip'
        HAVING count(*) > 0
      `);
      return result.rows.map((value: any) => ({
        id: value.id,
        geoType: "state",
        geoId: value.geo_id,
        geoName: value.geo_name,
        state: value.state,
        propertyType: null, bedsBand: null, bathsBand: null, yearBuiltBand: null, sizeBand: null,
        medianPrice: value.median_price === null ? null : Number(value.median_price),
        medianPricePerSqft: value.median_price_per_sqft === null ? null : Number(value.median_price_per_sqft),
        p25Price: value.p25_price === null ? null : Number(value.p25_price),
        p75Price: value.p75_price === null ? null : Number(value.p75_price),
        p25PricePerSqft: null, p75PricePerSqft: null,
        transactionCount: Number(value.transaction_count || 0),
        turnoverRate: null, volatility: null, trend3m: null,
        trend6m: value.trend_percent === null ? null : Number(value.trend_percent),
        trend12m: null,
        computedAt: new Date(value.computed_at),
        geographyId: `state:${geoId}`,
        publishedDatasetVersionId: value.dataset_version_id,
      }));
    }
    const result = await db.execute(sql`
      SELECT snapshot.*, geography.type AS geo_type, geography.zip_code, geography.canonical_name, geography.state
      FROM current_market_snapshots snapshot
      JOIN canonical_geographies geography ON geography.id = snapshot.geography_id
      WHERE geography.type = ${geoType}
        AND CASE WHEN ${geoType} = 'zip' THEN geography.zip_code = ${geoId} ELSE geography.id = ${geoId} END
      ORDER BY snapshot.computed_at DESC LIMIT 1
    `);
    return result.rows.map((value: any) => ({
      id: value.id,
      geoType: value.geo_type,
      geoId: value.zip_code || value.geography_id,
      geoName: value.canonical_name,
      state: value.state,
      propertyType: null, bedsBand: null, bathsBand: null, yearBuiltBand: null, sizeBand: null,
      medianPrice: value.median_price === null ? null : Number(value.median_price),
      medianPricePerSqft: value.median_price_per_sqft === null ? null : Number(value.median_price_per_sqft),
      p25Price: value.p25_price === null ? null : Number(value.p25_price),
      p75Price: value.p75_price === null ? null : Number(value.p75_price),
      p25PricePerSqft: null, p75PricePerSqft: null,
      transactionCount: Number(value.transaction_count || 0),
      turnoverRate: null, volatility: null, trend3m: null,
      trend6m: value.trend_percent === null ? null : Number(value.trend_percent),
      trend12m: null,
      computedAt: new Date(value.computed_at),
      geographyId: value.geography_id,
      publishedDatasetVersionId: value.dataset_version_id,
    }));
  } catch (error) {
    if (isMissingVersionedSchema(error)) return null;
    throw error;
  }
}

export async function publishedUpAndComing(state: string | undefined, limit: number): Promise<UpAndComingZip[] | null> {
  try {
    const published = await db.execute(sql`SELECT id FROM current_published_dataset LIMIT 1`);
    if (published.rows.length === 0) return null;
    const result = await db.execute(sql`
      SELECT ranking.rank, ranking.total_score, ranking.price_trend_score,
        ranking.transaction_velocity_score, ranking.liquidity_score, ranking.comp_depth_score,
        ranking.confidence_score, geography.zip_code, geography.canonical_name, geography.state,
        snapshot.trend_percent, snapshot.median_price, snapshot.median_price_per_sqft,
        snapshot.transaction_count,
        count(properties.id) FILTER (WHERE properties.id IS NOT NULL) AS property_count,
        CAST(round(avg(properties.opportunity_score)) AS INTEGER) AS avg_opportunity_score
      FROM current_ranking_snapshots ranking
      JOIN canonical_geographies geography ON geography.id = ranking.geography_id
      JOIN current_market_snapshots snapshot ON snapshot.geography_id = ranking.geography_id
      LEFT JOIN properties ON properties.geography_id = ranking.geography_id AND ${publicOpportunityPropertyPredicate()}
      WHERE geography.type = 'zip' AND (${state || null} IS NULL OR geography.state = ${state || null})
      GROUP BY ranking.rank, ranking.total_score, ranking.price_trend_score,
        ranking.transaction_velocity_score, ranking.liquidity_score, ranking.comp_depth_score,
        ranking.confidence_score, geography.zip_code, geography.canonical_name, geography.state,
        snapshot.trend_percent, snapshot.median_price, snapshot.median_price_per_sqft, snapshot.transaction_count
      HAVING count(properties.id) > 0
      ORDER BY ranking.rank
      LIMIT ${limit}
    `);
    return result.rows.map((value: any) => ({
      zipCode: value.zip_code,
      city: value.canonical_name,
      state: value.state,
      trendScore: Math.round(Number(value.total_score)),
      trend12m: null,
      trend6m: value.trend_percent === null ? null : Number(value.trend_percent),
      trend3m: null,
      medianPrice: value.median_price === null ? null : Number(value.median_price),
      medianPricePerSqft: value.median_price_per_sqft === null ? null : Number(value.median_price_per_sqft),
      transactionCount: Number(value.transaction_count || 0),
      avgOpportunityScore: value.avg_opportunity_score === null ? null : Number(value.avg_opportunity_score),
      propertyCount: Number(value.property_count || 0),
      momentum: Number(value.trend_percent || 0) > 0 ? "accelerating" : "steady",
      latitude: null,
      longitude: null,
    }));
  } catch (error) {
    if (isMissingVersionedSchema(error)) return null;
    throw error;
  }
}

// Unit pages need a transaction matched to the exact unit. A sale elsewhere in
// the building is useful context, but is not enough to publish thousands of
// otherwise-empty unit URLs.
function publicCondoUnitPredicate() {
  return publicUnitPageSql("condo_units");
}

export interface IStorage {
  // User operations
  getUser(id: string): Promise<User | undefined>;
  getUserByEmail(email: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;
  updateUserStripeInfo(userId: string, stripeInfo: {
    stripeCustomerId?: string;
    stripeSubscriptionId?: string | null;
    subscriptionTier?: string;
    subscriptionStatus?: string | null;
  }): Promise<User | undefined>;
  getUserByActivationToken(tokenHash: string): Promise<User | undefined>;
  activateUser(userId: string, passwordHash: string): Promise<User | undefined>;
  updateActivationToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void>;
  setResetToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void>;
  getUserByResetToken(tokenHash: string): Promise<User | undefined>;
  resetPassword(userId: string, passwordHash: string): Promise<User | undefined>;

  // Property operations
  getProperty(id: string): Promise<Property | undefined>;
  getPropertyByIdOrSlug(idOrSlug: string): Promise<Property | undefined>;
  getProperties(filters: ScreenerFilters, limit?: number, offset?: number): Promise<Property[]>;
  getCondoUnitsAsProperties(zipCodes: string[], limit?: number, offset?: number): Promise<Property[]>;
  getPropertiesByArea(geoType: string, geoId: string, limit?: number): Promise<Property[]>;
  getTopOpportunities(limit?: number): Promise<Property[]>;
  getAllPropertiesForSitemap(): Promise<Pick<Property, 'id' | 'address' | 'city' | 'zipCode'>[]>;
  getPropertyCountForSitemap(): Promise<number>;
  getPropertyCountForSitemapEligible(): Promise<number>;
  getPropertiesForSitemapEligible(limit: number, offset: number): Promise<Array<Pick<Property, 'id' | 'address' | 'city' | 'zipCode'> & { contentUpdatedAt: Date | null }>>;
  getPropertiesForSitemapPaginated(limit: number, offset: number): Promise<Pick<Property, 'id' | 'address' | 'city' | 'zipCode'>[]>;
  createProperty(property: InsertProperty): Promise<Property>;
  updateProperty(id: string, property: Partial<InsertProperty>): Promise<Property | undefined>;

  getStateStats(state: string): Promise<{ totalProperties: number; cities: { city: string; count: number; medianPrice: number }[]; medianPrice: number; propertyTypes: { type: string; count: number }[] }>;
  getCityStats(state: string, city: string): Promise<{ totalProperties: number; zips: { zipCode: string; count: number; medianPrice: number }[]; medianPrice: number; propertyTypes: { type: string; count: number }[] }>;
  getPropertiesByState(state: string, limit: number, offset: number): Promise<Property[]>;
  getPropertiesByCity(state: string, city: string, limit: number, offset: number): Promise<Property[]>;
  getPropertyCountByState(state: string): Promise<number>;
  getPropertyCountByCity(state: string, city: string): Promise<number>;
  getDistinctCities(state: string): Promise<string[]>;
  getDistinctStates(): Promise<string[]>;
  getSimilarProperties(propertyId: string, zipCode: string, propertyType: string | null, estimatedValue: number | null, limit?: number): Promise<Property[]>;
  getStateCityList(): Promise<{ state: string; cities: string[] }[]>;

  // Sales operations
  getSalesForProperty(propertyId: string): Promise<Sale[]>;
  getRecentSalesForArea(geoType: string, geoId: string, limit?: number): Promise<(Sale & { property: Property })[]>;
  getTopUnitsForBuilding(baseBbl: string, options?: { excludeBbl?: string; limit?: number }): Promise<Array<{
    unitBbl: string;
    slug: string | null;
    unitDesignation: string | null;
    unitDisplayAddress: string | null;
    lastSalePrice: number | null;
    lastSaleDate: string | null;
  }>>;
  createSale(sale: InsertSale): Promise<Sale>;

  // Market aggregate operations
  getMarketAggregates(geoType: string, geoId: string, filters?: any): Promise<MarketAggregate[]>;
  getMarketOverview(): Promise<MarketAggregate[]>;
  createMarketAggregate(aggregate: InsertMarketAggregate): Promise<MarketAggregate>;

  // Geo search
  searchGeo(query: string): Promise<Array<{ type: string; id: string; name: string; state: string }>>;
  searchUnified(query: string, entityFilter?: "all" | "buildings" | "units"): Promise<{
    buildings: Array<{ baseBbl: string; displayAddress: string; borough: string | null; unitCount: number }>;
    units: Array<{ unitBbl: string; baseBbl: string; unitDesignation: string | null; displayAddress: string | null; borough: string | null; slug: string | null }>;
    locations: Array<{ type: string; id: string; name: string; state: string }>;
  }>;

  // Coverage matrix operations
  getCoverageMatrix(state?: string): Promise<CoverageMatrix[]>;
  createCoverageMatrix(coverage: InsertCoverageMatrix): Promise<CoverageMatrix>;

  // Watchlist operations
  getWatchlists(userId: string): Promise<Watchlist[]>;
  getWatchlist(id: string): Promise<Watchlist | undefined>;
  createWatchlist(watchlist: InsertWatchlist): Promise<Watchlist>;
  deleteWatchlist(id: string): Promise<void>;

  // Watchlist property operations
  getWatchlistProperties(watchlistId: string): Promise<Property[]>;
  addPropertyToWatchlist(data: InsertWatchlistProperty): Promise<WatchlistProperty>;
  removePropertyFromWatchlist(watchlistId: string, propertyId: string): Promise<void>;

  // Alert operations
  getAlerts(userId: string): Promise<Alert[]>;
  createAlert(alert: InsertAlert): Promise<Alert>;
  updateAlert(id: string, alert: Partial<InsertAlert>): Promise<Alert | undefined>;
  deleteAlert(id: string, userId: string): Promise<void>;

  // Notification operations
  getNotifications(userId: string): Promise<Notification[]>;
  createNotification(notification: InsertNotification): Promise<Notification>;
  markNotificationRead(id: string): Promise<void>;

  // Comps operations
  getComps(propertyId: string): Promise<(Comp & { property: Property })[]>;
  createComp(comp: InsertComp): Promise<Comp>;

  // Data source operations
  getDataSources(): Promise<DataSource[]>;
  createDataSource(source: InsertDataSource): Promise<DataSource>;

  // AI chat operations
  getAiChats(userId: string): Promise<AiChat[]>;
  createAiChat(chat: InsertAiChat): Promise<AiChat>;

  // Up and coming ZIP codes
  getUpAndComingZips(state?: string, limit?: number): Promise<UpAndComingZip[]>;

  // NYC Deep Coverage - Property Signals
  getPropertySignals(propertyId: string): Promise<PropertySignalSummary | undefined>;
  getPropertySignalsByBbl(bbl: string): Promise<PropertySignalSummary | undefined>;
  createOrUpdatePropertySignals(signals: InsertPropertySignalSummary): Promise<PropertySignalSummary>;
  getPropertiesWithDeepCoverage(geoType: string, geoId: string, limit?: number): Promise<(Property & { signals?: PropertySignalSummary })[]>;
  getDeepCoverageCounts(geoType: string, geoId: string): Promise<{ totalProperties: number; withSignals: number }>;

  // Platform statistics
  getHomepageStats(): Promise<HomepageStats>;
  getPlatformStats(): Promise<{
    properties: number;
    sales: number;
    marketAggregates: number;
    comps: number;
    aiChats: number;
    dataSources: number;
  }>;

  // API Key operations
  getApiKey(id: string): Promise<ApiKey | undefined>;
  getApiKeyByPrefix(prefix: string): Promise<ApiKey | undefined>;
  getApiKeysByLastFour(lastFour: string): Promise<ApiKey[]>;
  getApiKeysForUser(userId: string): Promise<ApiKey[]>;
  createApiKey(apiKey: InsertApiKey): Promise<ApiKey>;
  updateApiKey(id: string, data: Partial<InsertApiKey>): Promise<ApiKey | undefined>;
  revokeApiKey(id: string): Promise<void>;
  incrementApiKeyUsage(id: string): Promise<void>;

  // Saved Search operations
  getSavedSearches(userId: string): Promise<SavedSearch[]>;
  getSavedSearch(id: string): Promise<SavedSearch | undefined>;
  createSavedSearch(search: InsertSavedSearch): Promise<SavedSearch>;
  updateSavedSearch(id: string, userId: string, data: Partial<InsertSavedSearch>): Promise<SavedSearch | undefined>;
  deleteSavedSearch(id: string, userId: string): Promise<void>;
  getActiveSavedSearchesByFrequency(frequency: string): Promise<SavedSearch[]>;
  updateSavedSearchMatchCount(id: string, count: number): Promise<void>;

  // Property Change operations
  createPropertyChange(change: InsertPropertyChange): Promise<PropertyChange>;
  getUnprocessedChanges(forDigest: boolean, limit?: number): Promise<PropertyChange[]>;
  markChangesProcessed(ids: string[], forDigest: boolean): Promise<void>;
  getRecentChangesForProperty(propertyId: string, since: Date): Promise<PropertyChange[]>;

  // Saved Search Notification operations
  createSavedSearchNotification(notification: InsertSavedSearchNotification): Promise<SavedSearchNotification>;
  getRecentNotificationsForSearch(searchId: string, limit?: number): Promise<SavedSearchNotification[]>;

  // Condo Units search
  searchCondoUnits(params: {
    borough?: string;
    zipCode?: string;
    baseBbl?: string;
    query?: string;
    unitTypes?: string[];
    limit?: number;
  }): Promise<Array<{
    unitBbl: string;
    baseBbl: string | null;
    unitDesignation: string | null;
    unitTypeHint: string | null;
    buildingDisplayAddress: string | null;
    unitDisplayAddress: string | null;
    borough: string | null;
    zipCode: string | null;
    latitude: number | null;
    longitude: number | null;
  }>>;

  // Building and Unit sales queries
  getSalesForBuilding(baseBbl: string, limit?: number): Promise<Array<{
    id: string;
    unitBbl: string | null;
    salePrice: number;
    saleDate: Date;
    rawAddress: string | null;
    rawAptNumber: string | null;
  }>>;

  getSalesForUnit(unitBbl: string): Promise<Array<{
    id: string;
    salePrice: number;
    saleDate: Date;
    rawAddress: string | null;
    rawAptNumber: string | null;
  }>>;

  // Buildings operations
  getBuilding(baseBbl: string): Promise<Building | undefined>;
  getBuildingsWithUnits(limit?: number, offset?: number): Promise<Building[]>;
  upsertBuilding(building: InsertBuilding): Promise<Building>;
  getBuildingInsights(baseBbl: string): Promise<{
    salesStats: {
      totalSales: number;
      avgPrice: number | null;
      medianPrice: number | null;
      minPrice: number | null;
      maxPrice: number | null;
      lastSaleDate: string | null;
      lastSalePrice: number | null;
    };
    yearlyTrend: Array<{
      year: number;
      count: number;
      medianPrice: number;
      minPrice: number;
      maxPrice: number;
    }>;
    unitMix: {
      residential: number;
      parking: number;
      storage: number;
      commercial: number;
      other: number;
    };
    areaContext: {
      geoType: "zip" | null;
      geoId: string | null;
      medianPrice: number | null;
      vsAreaPct: number | null;
    };
  }>;

  // Condo Unit operations
  getCondoUnit(unitBbl: string): Promise<{
    unitBbl: string;
    baseBbl: string;
    unitDesignation: string | null;
    unitTypeHint: string | null;
    buildingDisplayAddress: string | null;
    unitDisplayAddress: string | null;
    borough: string | null;
    zipCode: string | null;
    latitude: number | null;
    longitude: number | null;
    beds: number | null;
    baths: number | null;
    sqft: number | null;
  } | undefined>;

  getCondoUnitsForBuilding(baseBbl: string, params?: {
    unitTypes?: string[];
    limit?: number;
    offset?: number;
  }): Promise<Array<{
    unitBbl: string;
    unitDesignation: string | null;
    unitTypeHint: string | null;
    unitDisplayAddress: string | null;
  }>>;

  getUnitOpportunityData(unitBbl: string): Promise<{
    unitBbl: string;
    baseBbl: string;
    unitSales: Array<{ salePrice: number; saleDate: Date }>;
    buildingSales: Array<{ salePrice: number; saleDate: Date }>;
    buildingMedianPrice: number | null;
    buildingAvgPricePerYear: Array<{
      year: number;
      avgPrice: number;
      medianPrice: number;
      minPrice: number;
      maxPrice: number;
      saleCount: number;
      yoyPct: number | null;
    }>;
    buildingTrendSummary: {
      threeYearPct: number | null;
      lastYearPct: number | null;
      direction: "up" | "down" | "flat";
    } | null;
    lastSalePrice: number | null;
    lastSaleDate: Date | null;
    opportunityScore: number | null;
    scoreBreakdown: {
      vsMedian: number;
      trend: number;
      recency: number;
    } | null;
  } | null>;

  getTopUnitOpportunities(params?: {
    borough?: string;
    limit?: number;
    priceMin?: number;
    priceMax?: number;
    opportunityScoreMin?: number;
  }): Promise<Array<{
    unitBbl: string;
    baseBbl: string;
    slug: string | null;
    unitDesignation: string | null;
    unitDisplayAddress: string | null;
    buildingDisplayAddress: string | null;
    borough: string | null;
    zipCode: string | null;
    latitude: number | null;
    longitude: number | null;
    lastSalePrice: number;
    lastSaleDate: Date;
    opportunityScore: number;
    scoreDrivers: Array<{ label: string; value: string; impact: "positive" | "neutral" | "negative" }>;
    buildingMedianPrice: number | null;
    buildingSalesCount: number;
  }>>;

  // Unit slug operations
  getCondoUnitBySlug(slug: string): Promise<{
    unitBbl: string;
    baseBbl: string;
    slug: string | null;
    unitDesignation: string | null;
    unitTypeHint: string | null;
    buildingDisplayAddress: string | null;
    unitDisplayAddress: string | null;
    borough: string | null;
    zipCode: string | null;
    latitude: number | null;
    longitude: number | null;
  } | undefined>;

  getCondoUnitBySuffix(suffix: string): Promise<{
    unitBbl: string;
    baseBbl: string;
    slug: string | null;
    unitDesignation: string | null;
    unitTypeHint: string | null;
    buildingDisplayAddress: string | null;
    unitDisplayAddress: string | null;
    borough: string | null;
    zipCode: string | null;
    latitude: number | null;
    longitude: number | null;
  } | undefined>;

  getCondoUnitBySuffixAndBorough(suffix: string, borough: string): Promise<{
    unitBbl: string;
    baseBbl: string;
    slug: string | null;
    unitDesignation: string | null;
    unitTypeHint: string | null;
    buildingDisplayAddress: string | null;
    unitDisplayAddress: string | null;
    borough: string | null;
    zipCode: string | null;
    latitude: number | null;
    longitude: number | null;
  } | undefined>;

  getCondoUnitBySuffix9(suffix: string, borough: string): Promise<{
    unitBbl: string;
    baseBbl: string;
    slug: string | null;
    unitDesignation: string | null;
    unitTypeHint: string | null;
    buildingDisplayAddress: string | null;
    unitDisplayAddress: string | null;
    borough: string | null;
    zipCode: string | null;
    latitude: number | null;
    longitude: number | null;
  } | undefined>;

  updateUnitSlug(unitBbl: string, slug: string): Promise<void>;

  // Unit sitemap operations
  getUnitCountForSitemap(): Promise<number>;
  getUnitCountForSitemapEligible(): Promise<number>;
  getUnitsForSitemapEligible(limit: number, offset: number): Promise<Array<{
    unitBbl: string;
    slug: string | null;
    unitDesignation: string | null;
    buildingDisplayAddress: string | null;
    borough: string | null;
    contentUpdatedAt: Date | null;
  }>>;
  getUnitsForSitemapPaginated(limit: number, offset: number): Promise<Array<{
    unitBbl: string;
    slug: string | null;
    unitDesignation: string | null;
    buildingDisplayAddress: string | null;
    borough: string | null;
  }>>;
}

export class DatabaseStorage implements IStorage {
  // User operations
  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.email, email));
    return user;
  }

  async createUser(userData: InsertUser): Promise<User> {
    const [newUser] = await db
      .insert(users)
      .values(userData)
      .returning();
    return newUser;
  }

  async updateUserStripeInfo(userId: string, stripeInfo: {
    stripeCustomerId?: string;
    stripeSubscriptionId?: string | null;
    subscriptionTier?: string;
    subscriptionStatus?: string | null;
  }): Promise<User | undefined> {
    const [updatedUser] = await db
      .update(users)
      .set({ ...stripeInfo, updatedAt: new Date() })
      .where(eq(users.id, userId))
      .returning();
    return updatedUser;
  }

  async getUserByActivationToken(tokenHash: string): Promise<User | undefined> {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.activationTokenHash, tokenHash));
    return user;
  }

  async activateUser(userId: string, passwordHash: string): Promise<User | undefined> {
    const [updatedUser] = await db
      .update(users)
      .set({
        passwordHash,
        status: 'active',
        activationTokenHash: null,
        activationTokenExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId))
      .returning();
    return updatedUser;
  }

  async updateActivationToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
    await db
      .update(users)
      .set({
        activationTokenHash: tokenHash,
        activationTokenExpiresAt: expiresAt,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
  }

  async setResetToken(userId: string, tokenHash: string, expiresAt: Date): Promise<void> {
    await db
      .update(users)
      .set({
        resetTokenHash: tokenHash,
        resetTokenExpiresAt: expiresAt,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId));
  }

  async getUserByResetToken(tokenHash: string): Promise<User | undefined> {
    const [user] = await db
      .select()
      .from(users)
      .where(eq(users.resetTokenHash, tokenHash));
    return user;
  }

  async resetPassword(userId: string, passwordHash: string): Promise<User | undefined> {
    const [updatedUser] = await db
      .update(users)
      .set({
        passwordHash,
        resetTokenHash: null,
        resetTokenExpiresAt: null,
        updatedAt: new Date(),
      })
      .where(eq(users.id, userId))
      .returning();
    return updatedUser;
  }

  // Property operations
  async getProperty(id: string): Promise<Property | undefined> {
    const [property] = await db.select().from(properties).where(eq(properties.id, id));
    return property;
  }

  async getPropertyByIdOrSlug(idOrSlug: string): Promise<Property | undefined> {
    // Properties table uses ID only (no slug column)
    const [property] = await db
      .select()
      .from(properties)
      .where(and(eq(properties.id, idOrSlug), publicPropertyPredicate()));
    return property;
  }

  async getProperties(filters: ScreenerFilters, limit = 50, offset = 0): Promise<Property[]> {
    const conditions: any[] = [publicOpportunityPropertyPredicate()];

    if (filters.state) {
      conditions.push(eq(properties.state, filters.state));
    }
    if (filters.zipCodes && filters.zipCodes.length > 0) {
      conditions.push(inArray(properties.zipCode, filters.zipCodes));
    }
    if (filters.cities && filters.cities.length > 0) {
      conditions.push(inArray(properties.city, filters.cities));
    }
    if (filters.propertyTypes && filters.propertyTypes.length > 0) {
      conditions.push(inArray(properties.propertyType, filters.propertyTypes));
    }
    if (filters.priceMin) {
      conditions.push(gte(properties.estimatedValue, filters.priceMin));
    }
    if (filters.priceMax) {
      conditions.push(lte(properties.estimatedValue, filters.priceMax));
    }
    if (filters.opportunityScoreMin) {
      conditions.push(gte(properties.opportunityScore, filters.opportunityScoreMin));
    }
    if (filters.confidenceLevels && filters.confidenceLevels.length > 0) {
      conditions.push(inArray(properties.confidenceLevel, filters.confidenceLevels));
    }

    const query = conditions.length > 0
      ? db.select().from(properties).where(and(...conditions))
      : db.select().from(properties);

    return await query
      .orderBy(desc(properties.opportunityScore))
      .limit(limit)
      .offset(offset);
  }

  // Returns NYC condo UNITS shaped as Property records, using each unit's
  // most recent arms-length sale as the price. This avoids the building-shell
  // problem in the legacy properties table where NYC "condo" rows are whole
  // buildings (4000-6000 sqft, year_built 1870-1920) instead of real units.
  async getCondoUnitsAsProperties(zipCodes: string[], limit = 50, offset = 0): Promise<Property[]> {
    if (!zipCodes || zipCodes.length === 0) return [];
    const zipList = sql`SELECT value FROM json_each(${JSON.stringify(zipCodes)})`;
    const result: any = await db.execute(sql`
      WITH ranked_sales AS (
        SELECT s.unit_bbl, s.sale_price, s.sale_date,
          row_number() OVER (PARTITION BY s.unit_bbl ORDER BY s.sale_date DESC, s.id DESC) AS sale_rank
        FROM sales s
        JOIN condo_units cu ON cu.unit_bbl = s.unit_bbl
        WHERE cu.zip_code IN (${zipList})
          AND s.unit_bbl IS NOT NULL
          AND ${publicUnitPageSql("cu")}
          AND ${publicRecordedSaleSql("s", 100_000)}
          AND s.sale_date >= (strftime('%Y-%m-%dT%H:%M:%f', 'now', '-36 months') || '000Z')
      ), latest_sale AS (
        SELECT unit_bbl, sale_price, sale_date FROM ranked_sales WHERE sale_rank = 1
      )
      SELECT
        cu.unit_bbl                                AS id,
        cu.unit_bbl                                AS bbl,
        cu.base_bbl                                AS bbl_normalized,
        cu.unit_display_address                    AS address,
        cu.unit_designation                        AS unit,
        COALESCE(cu.borough, p.city, 'New York')   AS city,
        'NY'                                       AS state,
        cu.zip_code                                AS zip_code,
        p.county                                   AS county,
        p.neighborhood                             AS neighborhood,
        cu.latitude                                AS latitude,
        cu.longitude                               AS longitude,
        CAST(NULL AS INTEGER)                                  AS grid_lat,
        CAST(NULL AS INTEGER)                                  AS grid_lng,
        'Condo'                                    AS property_type,
        cu.beds                                    AS beds,
        cu.baths                                   AS baths,
        cu.sqft                                    AS sqft,
        CAST(NULL AS INTEGER)                                  AS lot_size,
        p.year_built                               AS year_built,
        ls.sale_price                              AS last_sale_price,
        ls.sale_date                               AS last_sale_date,
        ls.sale_price                              AS estimated_value,
        CASE WHEN cu.sqft IS NOT NULL AND cu.sqft >= 100
             THEN CAST((CAST(ls.sale_price AS REAL) / cu.sqft) AS REAL)
             ELSE NULL
        END                                        AS price_per_sqft,
        p.opportunity_score                        AS opportunity_score,
        p.confidence_level                         AS confidence_level,
        NULL                                 AS image_url,
        json_array('ACRIS','condo_units')       AS data_sources,
        cu.created_at                              AS created_at,
        cu.updated_at                              AS updated_at
      FROM latest_sale ls
      JOIN condo_units cu ON cu.unit_bbl = ls.unit_bbl
      LEFT JOIN properties p ON p.id = cu.building_property_id
      ORDER BY ls.sale_date DESC, p.opportunity_score DESC NULLS LAST, cu.unit_bbl ASC
      LIMIT ${limit} OFFSET ${offset}
    `);
    const rows: any[] = result.rows || [];
    return rows.map((r) => ({
      id: r.id,
      bbl: r.bbl,
      bblNormalized: r.bbl_normalized,
      address: r.address,
      unit: r.unit,
      city: r.city,
      state: r.state,
      zipCode: r.zip_code,
      county: r.county,
      neighborhood: r.neighborhood,
      latitude: r.latitude,
      longitude: r.longitude,
      gridLat: r.grid_lat,
      gridLng: r.grid_lng,
      propertyType: r.property_type,
      beds: r.beds,
      baths: r.baths,
      sqft: r.sqft,
      lotSize: r.lot_size,
      yearBuilt: r.year_built,
      lastSalePrice: r.last_sale_price,
      lastSaleDate: r.last_sale_date,
      estimatedValue: r.estimated_value,
      pricePerSqft: r.price_per_sqft,
      opportunityScore: r.opportunity_score,
      confidenceLevel: r.confidence_level,
      imageUrl: r.image_url,
      dataSources: typeof r.data_sources === "string" ? JSON.parse(r.data_sources) : r.data_sources,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    })) as Property[];
  }

  async getPropertiesByArea(geoType: string, geoId: string, limit = 50): Promise<Property[]> {
    let condition;

    switch (geoType.toLowerCase()) {
      case "zip":
        condition = eq(properties.zipCode, geoId);
        break;
      case "city":
        condition = eq(properties.city, geoId);
        break;
      case "state":
        condition = eq(properties.state, geoId);
        break;
      case "neighborhood":
        condition = eq(properties.neighborhood, geoId);
        break;
      default:
        return [];
    }

    return await db
      .select()
      .from(properties)
      .where(and(condition, publicPropertyPredicate()))
      .orderBy(desc(properties.opportunityScore))
      .limit(limit);
  }

  async getTopOpportunities(limit = 10): Promise<Property[]> {
    return await db
      .select()
      .from(properties)
      .where(and(gte(properties.opportunityScore, 70), publicPropertyPredicate()))
      .orderBy(desc(properties.opportunityScore))
      .limit(limit);
  }

  async getAllPropertiesForSitemap(): Promise<Pick<Property, 'id' | 'address' | 'city' | 'zipCode'>[]> {
    return await db
      .select({
        id: properties.id,
        address: properties.address,
        city: properties.city,
        zipCode: properties.zipCode,
      })
      .from(properties);
  }

  async getPropertyCountForSitemap(): Promise<number> {
    const result = await db
      .select({ count: sql<number>`CAST(count(*) AS INTEGER)` })
      .from(properties);
    return result[0]?.count ?? 0;
  }

  async getPropertiesForSitemapPaginated(limit: number, offset: number): Promise<Pick<Property, 'id' | 'address' | 'city' | 'zipCode'>[]> {
    return await db
      .select({
        id: properties.id,
        address: properties.address,
        city: properties.city,
        zipCode: properties.zipCode,
      })
      .from(properties)
      .limit(limit)
      .offset(offset);
  }

  // SEO: only include properties with real signal — coordinates + a price.
  // Pages without these read as templates and trigger crawled-not-indexed.
  async getPropertyCountForSitemapEligible(): Promise<number> {
    const result: any = await db.execute(sql`
      SELECT CAST(COUNT(*) AS INTEGER) AS count
      FROM properties p
      WHERE ${publicPropertyPageSql("p")}
    `);
    return Number(result.rows?.[0]?.count || 0);
  }

  async getPropertiesForSitemapEligible(limit: number, offset: number): Promise<Array<Pick<Property, 'id' | 'address' | 'city' | 'zipCode'> & { contentUpdatedAt: Date | null }>> {
    const result: any = await db.execute(sql`
      SELECT p.id, p.address, p.city, p.zip_code,
             MAX(COALESCE(p.updated_at, ''), COALESCE((
               SELECT MAX(COALESCE(s.created_at, s.sale_date)) FROM sales s
               WHERE s.property_id = p.id
                 AND s.sale_price BETWEEN 50000 AND 100000000
                 AND (s.source_id IS NOT NULL OR s.match_method IS NOT NULL
                   OR s.raw_block IS NOT NULL OR s.raw_lot IS NOT NULL)
             ), '')) AS content_updated_at
      FROM properties p
      WHERE ${publicPropertyPageSql("p")}
      ORDER BY p.id
      LIMIT ${limit} OFFSET ${offset}
    `);
    return (result.rows || []).map((r: any) => ({
      id: r.id,
      address: r.address,
      city: r.city,
      zipCode: r.zip_code,
      contentUpdatedAt: r.content_updated_at ? new Date(r.content_updated_at) : null,
    }));
  }

  async createProperty(property: InsertProperty): Promise<Property> {
    const [created] = await db.insert(properties).values(property).returning();
    return created;
  }

  async updateProperty(id: string, property: Partial<InsertProperty>): Promise<Property | undefined> {
    const [updated] = await db
      .update(properties)
      .set({ ...property, updatedAt: new Date() })
      .where(eq(properties.id, id))
      .returning();
    return updated;
  }

  async getStateStats(state: string) {
    const upperState = state.toUpperCase();
    const [totalResult] = await db.select({ count: sql<number>`CAST(count(*) AS INTEGER)` }).from(properties).where(and(eq(properties.state, upperState), publicPropertyPredicate()));
    const [medianResult] = await db.select({ median: sql<number>`${roundedInteger(percentile(sql`estimated_value`, 0.5))}` }).from(properties).where(and(eq(properties.state, upperState), gte(properties.estimatedValue, 1), publicPropertyPredicate()));

    const cityRows = await db.execute(sql`
      SELECT city, CAST(COUNT(*) AS INTEGER) as count,
        ${roundedInteger(percentile(sql`estimated_value`, 0.5))} as median_price
      FROM properties
      WHERE state = ${upperState} AND city IS NOT NULL AND estimated_value > 0
        AND ${publicPropertyPredicate()}
      GROUP BY city ORDER BY count DESC LIMIT 50
    `);

    const typeRows = await db.execute(sql`
      SELECT property_type as type, CAST(COUNT(*) AS INTEGER) as count
      FROM properties
      WHERE state = ${upperState} AND property_type IS NOT NULL
        AND ${publicPropertyPredicate()}
      GROUP BY property_type ORDER BY count DESC
    `);

    return {
      totalProperties: totalResult?.count || 0,
      medianPrice: medianResult?.median || 0,
      cities: (cityRows.rows as any[]).map(r => ({ city: r.city, count: parseInt(r.count), medianPrice: parseInt(r.median_price) || 0 })),
      propertyTypes: (typeRows.rows as any[]).map(r => ({ type: r.type, count: parseInt(r.count) })),
    };
  }

  async getCityStats(state: string, city: string) {
    const upperState = state.toUpperCase();
    const [totalResult] = await db.select({ count: sql<number>`CAST(count(*) AS INTEGER)` }).from(properties).where(and(eq(properties.state, upperState), eq(properties.city, city), publicPropertyPredicate()));
    const [medianResult] = await db.select({ median: sql<number>`${roundedInteger(percentile(sql`estimated_value`, 0.5))}` }).from(properties).where(and(eq(properties.state, upperState), eq(properties.city, city), gte(properties.estimatedValue, 1), publicPropertyPredicate()));

    const zipRows = await db.execute(sql`
      SELECT zip_code, CAST(COUNT(*) AS INTEGER) as count,
        ${roundedInteger(percentile(sql`estimated_value`, 0.5))} as median_price
      FROM properties
      WHERE state = ${upperState} AND city = ${city} AND zip_code IS NOT NULL AND estimated_value > 0
        AND ${publicPropertyPredicate()}
      GROUP BY zip_code ORDER BY count DESC
    `);

    const typeRows = await db.execute(sql`
      SELECT property_type as type, CAST(COUNT(*) AS INTEGER) as count
      FROM properties
      WHERE state = ${upperState} AND city = ${city} AND property_type IS NOT NULL
        AND ${publicPropertyPredicate()}
      GROUP BY property_type ORDER BY count DESC
    `);

    return {
      totalProperties: totalResult?.count || 0,
      medianPrice: medianResult?.median || 0,
      zips: (zipRows.rows as any[]).map(r => ({ zipCode: r.zip_code, count: parseInt(r.count), medianPrice: parseInt(r.median_price) || 0 })),
      propertyTypes: (typeRows.rows as any[]).map(r => ({ type: r.type, count: parseInt(r.count) })),
    };
  }

  async getPropertiesByState(state: string, limit: number, offset: number): Promise<Property[]> {
    return await db.select().from(properties)
      .where(and(eq(properties.state, state.toUpperCase()), publicPropertyPredicate()))
      .orderBy(desc(properties.opportunityScore))
      .limit(limit).offset(offset);
  }

  async getPropertiesByCity(state: string, city: string, limit: number, offset: number): Promise<Property[]> {
    return await db.select().from(properties)
      .where(and(eq(properties.state, state.toUpperCase()), eq(properties.city, city), publicPropertyPredicate()))
      .orderBy(desc(properties.opportunityScore))
      .limit(limit).offset(offset);
  }

  async getPropertyCountByState(state: string): Promise<number> {
    const [result] = await db.select({ count: sql<number>`CAST(count(*) AS INTEGER)` }).from(properties).where(and(eq(properties.state, state.toUpperCase()), publicPropertyPredicate()));
    return result?.count || 0;
  }

  async getPropertyCountByCity(state: string, city: string): Promise<number> {
    const [result] = await db.select({ count: sql<number>`CAST(count(*) AS INTEGER)` }).from(properties).where(and(eq(properties.state, state.toUpperCase()), eq(properties.city, city), publicPropertyPredicate()));
    return result?.count || 0;
  }

  async getDistinctCities(state: string): Promise<string[]> {
    const rows = await db.execute(sql`SELECT DISTINCT city FROM properties WHERE state = ${state.toUpperCase()} AND city IS NOT NULL AND ${publicPropertyPredicate()} ORDER BY city`);
    return (rows.rows as any[]).map(r => r.city);
  }

  async getDistinctStates(): Promise<string[]> {
    const rows = await db.execute(sql`SELECT DISTINCT state FROM properties WHERE state IS NOT NULL AND ${publicPropertyPredicate()} ORDER BY state`);
    return (rows.rows as any[]).map(r => r.state);
  }

  async getSimilarProperties(propertyId: string, zipCode: string, propertyType: string | null, estimatedValue: number | null, limit = 6): Promise<Property[]> {
    const conditions = [
      eq(properties.zipCode, zipCode),
      sql`${properties.id} != ${propertyId}`,
      publicPropertyPredicate(),
    ];
    if (propertyType) {
      conditions.push(eq(properties.propertyType, propertyType));
    }
    if (estimatedValue && estimatedValue > 0) {
      const low = Math.round(estimatedValue * 0.5);
      const high = Math.round(estimatedValue * 1.5);
      conditions.push(gte(properties.estimatedValue, low));
      conditions.push(lte(properties.estimatedValue, high));
    }

    let results = await db.select().from(properties)
      .where(and(...conditions))
      .orderBy(desc(properties.opportunityScore))
      .limit(limit);

    if (results.length < 3 && propertyType) {
      results = await db.select().from(properties)
        .where(and(
          eq(properties.zipCode, zipCode),
          sql`${properties.id} != ${propertyId}`,
          publicPropertyPredicate(),
        ))
        .orderBy(desc(properties.opportunityScore))
        .limit(limit);
    }

    return results;
  }

  async getStateCityList(): Promise<{ state: string; cities: string[] }[]> {
    const rows = await db.execute(sql`
      SELECT state, json_group_array(DISTINCT city ORDER BY city) as cities
      FROM properties
      WHERE state IS NOT NULL AND city IS NOT NULL
        AND ${publicPropertyPredicate()}
      GROUP BY state ORDER BY state
    `);
    return (rows.rows as any[]).map(r => ({ state: r.state, cities: typeof r.cities === "string" ? JSON.parse(r.cities) : r.cities }));
  }

  // Sales operations
  async getSalesForProperty(propertyId: string): Promise<Sale[]> {
    return await db
      .select()
      .from(sales)
      .where(eq(sales.propertyId, propertyId))
      .orderBy(desc(sales.saleDate));
  }

  async getRecentSalesForArea(geoType: string, geoId: string, limit = 20): Promise<(Sale & { property: Property })[]> {
    let whereCondition;

    if (geoType === "zip") {
      whereCondition = eq(properties.zipCode, geoId);
    } else if (geoType === "city") {
      // Properties.city stores titlecase ("Hoboken") but the UI/popular chips
      // use slugged lowercase ids ("hoboken"). Match case-insensitively.
      whereCondition = like(properties.city, geoId);
    } else if (geoType === "neighborhood") {
      // Aggregates store kebab-case ("cd-108") while properties.neighborhood
      // stores the original CD code with a space ("CD 108"). Try both.
      const variants = [
        geoId,
        geoId.toUpperCase().replace(/-/g, " "),
      ];
      whereCondition = inArray(properties.neighborhood, variants);
    } else if (geoType === "state") {
      whereCondition = eq(properties.state, geoId);
    } else {
      return [];
    }

    const results = await db
      .select({
        sale: sales,
        property: properties,
      })
      .from(sales)
      .innerJoin(properties, eq(sales.propertyId, properties.id))
      .where(and(
        whereCondition,
        publicPropertyPredicate(),
        gte(sales.salePrice, 50_000),
        lte(sales.salePrice, 100_000_000),
        sql`${sales.saleDate} >= (strftime('%Y-%m-%dT%H:%M:%f', 'now', '-120 months') || '000Z')`,
        sql`(
          sales.source_id IS NOT NULL
          OR ${sales.matchMethod} IS NOT NULL
          OR ${sales.rawBlock} IS NOT NULL
          OR ${sales.rawLot} IS NOT NULL
        )`,
        sql`NOT EXISTS (
          SELECT 1 FROM data_quality_quarantine recent_sale_quarantine
          WHERE recent_sale_quarantine.source_table = 'sales'
            AND recent_sale_quarantine.source_id = ${sales.id}
            AND recent_sale_quarantine.review_status IN ('pending', 'rejected')
        )`,
      ))
      .orderBy(desc(sales.saleDate))
      .limit(limit);

    return results.map((r) => ({
      ...r.sale,
      property: r.property,
    }));
  }

  async getTopUnitsForBuilding(baseBbl: string, options: { excludeBbl?: string; limit?: number } = {}): Promise<Array<{
    unitBbl: string;
    slug: string | null;
    unitDesignation: string | null;
    unitDisplayAddress: string | null;
    lastSalePrice: number | null;
    lastSaleDate: string | null;
  }>> {
    const { excludeBbl, limit = 8 } = options;
    const result: any = await db.execute(sql`
      SELECT
        cu.unit_bbl,
        cu.slug,
        cu.unit_designation,
        cu.unit_display_address,
        (SELECT s.sale_price FROM sales s
         WHERE s.unit_bbl = cu.unit_bbl AND s.sale_price >= 100000
         ORDER BY s.sale_date DESC LIMIT 1) AS last_sale_price,
        (SELECT s.sale_date FROM sales s
         WHERE s.unit_bbl = cu.unit_bbl AND s.sale_price >= 100000
         ORDER BY s.sale_date DESC LIMIT 1) AS last_sale_date
      FROM condo_units cu
      WHERE cu.base_bbl = ${baseBbl}
        AND cu.unit_type_hint = 'residential'
        AND (${excludeBbl ?? null} IS NULL OR cu.unit_bbl != ${excludeBbl ?? ""})
        AND EXISTS (
          SELECT 1 FROM sales s
          WHERE s.unit_bbl = cu.unit_bbl AND s.sale_price >= 100000
        )
      ORDER BY last_sale_date DESC NULLS LAST
      LIMIT ${limit}
    `);
    return (result.rows || []).map((r: any) => ({
      unitBbl: r.unit_bbl,
      slug: r.slug,
      unitDesignation: r.unit_designation,
      unitDisplayAddress: r.unit_display_address,
      lastSalePrice: r.last_sale_price ? Number(r.last_sale_price) : null,
      lastSaleDate: r.last_sale_date ? String(r.last_sale_date) : null,
    }));
  }

  async createSale(sale: InsertSale): Promise<Sale> {
    const [created] = await db.insert(sales).values(sale).returning();
    return created;
  }

  // Market aggregate operations
  async getMarketAggregates(geoType: string, geoId: string, filters?: any): Promise<MarketAggregate[]> {
    if (!filters?.propertyType && !filters?.bedsBand && !filters?.yearBuiltBand) {
      const published = await publishedMarketAggregates(geoType, geoId);
      if (published !== null) return published;
    }
    // City ids in the UI/popular chips are lowercase slugs ("hoboken") but
    // most aggregate rows use the same case. Match case-insensitively for
    // safety. Same for neighborhood (kebab-case "cd-108").
    const idCondition =
      geoType === "city" || geoType === "neighborhood"
        ? like(marketAggregates.geoId, geoId)
        : eq(marketAggregates.geoId, geoId);

    const conditions = [
      eq(marketAggregates.geoType, geoType),
      idCondition,
    ];

    if (filters?.propertyType && filters.propertyType !== "all") {
      conditions.push(eq(marketAggregates.propertyType, filters.propertyType));
    }
    if (filters?.bedsBand && filters.bedsBand !== "all") {
      conditions.push(eq(marketAggregates.bedsBand, filters.bedsBand));
    }
    if (filters?.yearBuiltBand && filters.yearBuiltBand !== "all") {
      conditions.push(eq(marketAggregates.yearBuiltBand, filters.yearBuiltBand));
    }

    const rows = await db
      .select()
      .from(marketAggregates)
      .where(and(...conditions))
      .orderBy(desc(marketAggregates.computedAt))
      .limit(1);

    if (rows.length > 0) {
      const row = rows[0];
      const isPlausibleStateAggregate =
        geoType !== "state" ||
        (Number(row.medianPrice || 0) >= 50_000 &&
          Number(row.medianPrice || 0) <= 20_000_000 &&
          Number(row.transactionCount || 0) > 0);

      if (isPlausibleStateAggregate) return rows;
    }

    // Fall back: state-level aggregates aren't pre-computed, so synthesize one
    // on the fly from the per-ZIP rows for that state. Uses median-of-medians
    // for price stats and sums transaction counts; good enough for a
    // state-overview number until we add a real state aggregator to the ETL.
    if (geoType === "state") {
      const zipRows = await db
        .select()
        .from(marketAggregates)
        .where(and(eq(marketAggregates.geoType, "zip"), eq(marketAggregates.state, geoId)));

      if (zipRows.length === 0) return [];

      const median = (xs: number[]): number => {
        const arr = xs.filter((v) => v !== null && v !== undefined && !Number.isNaN(v)).sort((a, b) => a - b);
        if (arr.length === 0) return 0;
        const mid = Math.floor(arr.length / 2);
        return arr.length % 2 === 0 ? (arr[mid - 1] + arr[mid]) / 2 : arr[mid];
      };

      const synthetic: MarketAggregate = {
        id: `state-synthetic-${geoId}`,
        geoType: "state",
        geoId,
        geoName: geoId === "NY" ? "New York" : geoId === "NJ" ? "New Jersey" : geoId === "CT" ? "Connecticut" : geoId,
        state: geoId,
        propertyType: null,
        bedsBand: null,
        bathsBand: null,
        yearBuiltBand: null,
        sizeBand: null,
        medianPrice: median(zipRows.map((r) => Number(r.medianPrice || 0))),
        medianPricePerSqft: median(zipRows.map((r) => Number(r.medianPricePerSqft || 0))),
        p25Price: median(zipRows.map((r) => Number(r.p25Price || 0))),
        p75Price: median(zipRows.map((r) => Number(r.p75Price || 0))),
        p25PricePerSqft: median(zipRows.map((r) => Number(r.p25PricePerSqft || 0))),
        p75PricePerSqft: median(zipRows.map((r) => Number(r.p75PricePerSqft || 0))),
        transactionCount: zipRows.reduce((sum, r) => sum + (r.transactionCount || 0), 0),
        turnoverRate: median(zipRows.map((r) => Number(r.turnoverRate || 0))),
        volatility: median(zipRows.map((r) => Number(r.volatility || 0))),
        trend3m: median(zipRows.map((r) => Number(r.trend3m || 0))),
        trend6m: median(zipRows.map((r) => Number(r.trend6m || 0))),
        trend12m: median(zipRows.map((r) => Number(r.trend12m || 0))),
        computedAt: new Date(),
      };

      return [synthetic];
    }

    return [];
  }

  async getMarketOverview(): Promise<MarketAggregate[]> {
    const overview = await Promise.all(
      ["NY", "NJ", "CT"].map(async (state) => {
        const rows = await this.getMarketAggregates("state", state);
        const row = rows[0];
        if (!row) return null;

        const medianPrice = Number(row.medianPrice || 0);
        const transactions = Number(row.transactionCount || 0);
        if (medianPrice < 50_000 || medianPrice > 20_000_000 || transactions < 1) {
          return null;
        }
        return row;
      }),
    );

    return overview.filter((row): row is MarketAggregate => row !== null);
  }

  async createMarketAggregate(aggregate: InsertMarketAggregate): Promise<MarketAggregate> {
    const [created] = await db.insert(marketAggregates).values(aggregate).returning();
    return created;
  }

  // Geo search
  async searchGeo(query: string): Promise<Array<{ type: string; id: string; name: string; state: string }>> {
    // Neighborhood name to CD code mapping for common NYC neighborhoods
    const neighborhoodMappings: Record<string, { code: string; name: string; city: string }> = {
      "upper east side": { code: "CD 108", name: "Upper East Side", city: "Manhattan" },
      "upper west side": { code: "CD 107", name: "Upper West Side", city: "Manhattan" },
      "midtown": { code: "CD 105", name: "Midtown", city: "Manhattan" },
      "chelsea": { code: "CD 104", name: "Chelsea", city: "Manhattan" },
      "greenwich village": { code: "CD 102", name: "Greenwich Village", city: "Manhattan" },
      "soho": { code: "CD 102", name: "SoHo", city: "Manhattan" },
      "tribeca": { code: "CD 101", name: "Tribeca", city: "Manhattan" },
      "lower east side": { code: "CD 103", name: "Lower East Side", city: "Manhattan" },
      "east village": { code: "CD 103", name: "East Village", city: "Manhattan" },
      "harlem": { code: "CD 110", name: "Harlem", city: "Manhattan" },
      "east harlem": { code: "CD 111", name: "East Harlem", city: "Manhattan" },
      "washington heights": { code: "CD 112", name: "Washington Heights", city: "Manhattan" },
      "williamsburg": { code: "CD 301", name: "Williamsburg", city: "Brooklyn" },
      "brooklyn heights": { code: "CD 302", name: "Brooklyn Heights", city: "Brooklyn" },
      "park slope": { code: "CD 306", name: "Park Slope", city: "Brooklyn" },
      "bed stuy": { code: "CD 303", name: "Bedford-Stuyvesant", city: "Brooklyn" },
      "bedford stuyvesant": { code: "CD 303", name: "Bedford-Stuyvesant", city: "Brooklyn" },
      "bushwick": { code: "CD 304", name: "Bushwick", city: "Brooklyn" },
      "crown heights": { code: "CD 308", name: "Crown Heights", city: "Brooklyn" },
      "astoria": { code: "CD 401", name: "Astoria", city: "Queens" },
      "long island city": { code: "CD 402", name: "Long Island City", city: "Queens" },
      "flushing": { code: "CD 407", name: "Flushing", city: "Queens" },
      "jamaica": { code: "CD 412", name: "Jamaica", city: "Queens" },
      "south bronx": { code: "CD 201", name: "South Bronx", city: "Bronx" },
      "fordham": { code: "CD 205", name: "Fordham", city: "Bronx" },
      "riverdale": { code: "CD 208", name: "Riverdale", city: "Bronx" },
    };

    const queryLower = query.toLowerCase();

    const stateSearchMap: Record<string, { id: string; name: string }> = {
      "new york": { id: "NY", name: "New York" },
      "ny": { id: "NY", name: "New York" },
      "new jersey": { id: "NJ", name: "New Jersey" },
      "nj": { id: "NJ", name: "New Jersey" },
      "jersey": { id: "NJ", name: "New Jersey" },
      "connecticut": { id: "CT", name: "Connecticut" },
      "ct": { id: "CT", name: "Connecticut" },
    };
    const stateMatches: Array<{ type: string; id: string; name: string; state: string }> = [];
    for (const [key, value] of Object.entries(stateSearchMap)) {
      if (key.startsWith(queryLower) || queryLower.startsWith(key)) {
        if (!stateMatches.find(m => m.id === value.id)) {
          stateMatches.push({ type: "state", id: value.id, name: value.name, state: value.id });
        }
      }
    }

    const neighborhoodMatches: Array<{ type: string; id: string; name: string; state: string }> = [];

    // Check for neighborhood name matches.
    // Aggregates are stored with kebab-case ids ("cd-108"), so we slug the
    // mapping's CD code to the same format the API expects.
    for (const [key, value] of Object.entries(neighborhoodMappings)) {
      if (key.includes(queryLower) || queryLower.includes(key.split(" ")[0])) {
        neighborhoodMatches.push({
          type: "neighborhood",
          id: value.code.toLowerCase().replace(/\s+/g, "-"),
          name: `${value.name}, ${value.city}`,
          state: "NY",
        });
      }
    }

    const zipMatches = await db
      .select({
        id: properties.zipCode,
        name: properties.zipCode,
        state: properties.state,
      })
      .from(properties)
      .where(like(properties.zipCode, `${query}%`))
      .groupBy(properties.zipCode, properties.state)
      .limit(5);

    const cityMatches = await db
      .select({
        id: properties.city,
        name: properties.city,
        state: properties.state,
      })
      .from(properties)
      .where(like(properties.city, `%${query}%`))
      .groupBy(properties.city, properties.state)
      .limit(5);

    return [
      ...stateMatches,
      ...neighborhoodMatches.slice(0, 5),
      ...zipMatches.map((z) => ({ type: "zip", id: z.id, name: z.name, state: z.state })),
      ...cityMatches.map((c) => ({ type: "city", id: c.id, name: c.name, state: c.state })),
    ];
  }

  // Smart NYC address parser
  private parseNYCAddress(query: string): { buildingQuery: string; unitDesignation: string | null } {
    // Normalize and tokenize
    let normalized = query.trim().toLowerCase();

    // Expand directional abbreviations
    normalized = normalized
      .replace(/\be\b/gi, "east")
      .replace(/\bw\b/gi, "west")
      .replace(/\bn\b/gi, "north")
      .replace(/\bs\b/gi, "south");

    // Normalize ordinals (72nd -> 72, 1st -> 1)
    normalized = normalized.replace(/(\d+)(st|nd|rd|th)\b/gi, "$1");

    // Normalize street type abbreviations
    normalized = normalized
      .replace(/\bave(nue)?\b/gi, "avenue")
      .replace(/\bblvd\b/gi, "boulevard")
      .replace(/\bpkwy\b/gi, "parkway")
      .replace(/\bpl\b/gi, "place")
      .replace(/\bdr\b/gi, "drive");

    // Remove "street" word as DB format doesn't always include it
    normalized = normalized.replace(/\bstreet\b/gi, "");

    // Tokenize
    const tokens = normalized.split(/\s+/).filter(t => t.length > 0);

    if (tokens.length === 0) {
      return { buildingQuery: query, unitDesignation: null };
    }

    // Pattern: [street number] [direction?] [street number/name] [unit?]
    // Examples: "52 east 72 12b" -> building: "52 east 72", unit: "12b"
    //           "404 east 76" -> building: "404 east 76", unit: null

    // Check if first token is a street number
    const firstIsNumber = /^\d+$/.test(tokens[0]);
    if (!firstIsNumber) {
      // Not a typical address, return as-is
      return { buildingQuery: normalized.replace(/\s+/g, " ").trim(), unitDesignation: null };
    }

    // Find where building address ends and unit begins
    // Heuristics:
    // - Unit designations typically: alphanumeric like "12b", "PH2", "3A", or start with letters
    // - Building addresses: number + direction + street number/name

    let buildingTokens: string[] = [tokens[0]]; // Start with street number
    let unitDesignation: string | null = null;

    for (let i = 1; i < tokens.length; i++) {
      const token = tokens[i];
      const isDirection = /^(east|west|north|south)$/.test(token);
      const isStreetNumber = /^\d+$/.test(token);
      const isStreetName = /^(avenue|broadway|park|madison|lexington|boulevard|parkway|place|drive)$/.test(token);
      const isUnitPrefix = /^(apt|unit|ph|phd|penthouse|#)$/i.test(token);
      const looksLikeUnit = /^([a-z]+\d+|\d+[a-z]+|ph\d*|phd?\d*|[a-z]{1,2})$/i.test(token);

      // If we see a unit prefix, everything after is the unit
      if (isUnitPrefix) {
        unitDesignation = tokens.slice(i + 1).join(" ").toUpperCase() || token.toUpperCase();
        break;
      }

      // If this looks like a unit designation and we already have a reasonable building address
      if (buildingTokens.length >= 2 && looksLikeUnit && !isDirection && !isStreetNumber && !isStreetName) {
        // Check if remaining tokens are all unit-like
        const remaining = tokens.slice(i);
        const allUnitLike = remaining.every(t =>
          /^([a-z]+\d+|\d+[a-z]+|ph\d*|phd?\d*|[a-z]{1,2}|\d+)$/i.test(t)
        );

        if (allUnitLike && remaining.length <= 2) {
          unitDesignation = remaining.join("").toUpperCase();
          break;
        }
      }

      // Otherwise, this is part of the building address
      buildingTokens.push(token);
    }

    const buildingQuery = buildingTokens.join(" ").trim();

    return { buildingQuery, unitDesignation };
  }

  async searchUnified(query: string, entityFilter: "all" | "buildings" | "units" = "all"): Promise<{
    buildings: Array<{ baseBbl: string; displayAddress: string; borough: string | null; unitCount: number }>;
    units: Array<{ unitBbl: string; baseBbl: string; unitDesignation: string | null; displayAddress: string | null; borough: string | null; slug: string | null }>;
    locations: Array<{ type: string; id: string; name: string; state: string }>;
  }> {
    // Parse the address using smart NYC address parser
    const { buildingQuery, unitDesignation } = this.parseNYCAddress(query);

    const searchQuery = `%${buildingQuery}%`;

    // Search buildings by normalized address
    const buildingResults = entityFilter === "units" ? [] : await db
      .select({
        baseBbl: buildings.baseBbl,
        displayAddress: buildings.displayAddress,
        borough: buildings.borough,
        unitCount: buildings.unitCount,
      })
      .from(buildings)
      .where(
        or(
          like(buildings.displayAddress, searchQuery),
          like(buildings.baseBbl, searchQuery)
        )
      )
      .limit(10);

    // Search units - if unit designation detected, search more precisely
    let unitResults: Array<{ unitBbl: string; baseBbl: string; unitDesignation: string | null; displayAddress: string | null; borough: string | null; slug: string | null }> = [];

    if (entityFilter !== "buildings") {
      if (unitDesignation && buildingResults.length > 0) {
        // Search for specific unit in matched buildings
        const buildingBbls = buildingResults.map(b => b.baseBbl);
        unitResults = await db
          .select({
            unitBbl: condoUnits.unitBbl,
            baseBbl: condoUnits.baseBbl,
            unitDesignation: condoUnits.unitDesignation,
            displayAddress: condoUnits.unitDisplayAddress,
            borough: condoUnits.borough,
            slug: condoUnits.slug,
          })
          .from(condoUnits)
          .where(
            and(
              publicCondoUnitPredicate(),
              inArray(condoUnits.baseBbl, buildingBbls),
              or(
                like(condoUnits.unitDesignation, `%${unitDesignation}%`),
                like(condoUnits.unitDesignation, unitDesignation)
              )
            )
          )
          .limit(10);
      } else {
        // General unit search
        unitResults = await db
          .select({
            unitBbl: condoUnits.unitBbl,
            baseBbl: condoUnits.baseBbl,
            unitDesignation: condoUnits.unitDesignation,
            displayAddress: condoUnits.unitDisplayAddress,
            borough: condoUnits.borough,
            slug: condoUnits.slug,
          })
          .from(condoUnits)
          .where(
            and(
              publicCondoUnitPredicate(),
              or(
                like(condoUnits.unitDisplayAddress, searchQuery),
                like(condoUnits.unitDesignation, `%${query}%`),
                like(condoUnits.unitBbl, `%${query.replace(/[-\s]/g, "")}%`)
              )
            )
          )
          .limit(10);
      }
    }

    // Get location results only for "all" filter
    const locations = entityFilter === "all" ? await this.searchGeo(query) : [];

    return {
      buildings: buildingResults.map(b => ({
        baseBbl: b.baseBbl,
        displayAddress: b.displayAddress || "",
        borough: b.borough,
        unitCount: b.unitCount || 0,
      })),
      units: unitResults,
      locations,
    };
  }

  // Coverage matrix operations
  async getCoverageMatrix(state?: string): Promise<CoverageMatrix[]> {
    if (state) {
      return await db.select().from(coverageMatrix).where(eq(coverageMatrix.state, state));
    }
    return await db.select().from(coverageMatrix);
  }

  async createCoverageMatrix(coverage: InsertCoverageMatrix): Promise<CoverageMatrix> {
    const [created] = await db.insert(coverageMatrix).values(coverage).returning();
    return created;
  }

  // Watchlist operations
  async getWatchlists(userId: string): Promise<Watchlist[]> {
    return await db
      .select()
      .from(watchlists)
      .where(eq(watchlists.userId, userId))
      .orderBy(desc(watchlists.createdAt));
  }

  async getWatchlist(id: string): Promise<Watchlist | undefined> {
    const [watchlist] = await db.select().from(watchlists).where(eq(watchlists.id, id));
    return watchlist;
  }

  async createWatchlist(watchlist: InsertWatchlist): Promise<Watchlist> {
    const [created] = await db.insert(watchlists).values(watchlist).returning();
    return created;
  }

  async deleteWatchlist(id: string): Promise<void> {
    await db.delete(watchlistProperties).where(eq(watchlistProperties.watchlistId, id));
    await db.delete(alerts).where(eq(alerts.watchlistId, id));
    await db.delete(watchlists).where(eq(watchlists.id, id));
  }

  // Watchlist property operations
  async getWatchlistProperties(watchlistId: string): Promise<Property[]> {
    const result = await db
      .select({ property: properties })
      .from(watchlistProperties)
      .innerJoin(properties, eq(watchlistProperties.propertyId, properties.id))
      .where(eq(watchlistProperties.watchlistId, watchlistId));
    return result.map((r) => r.property);
  }

  async addPropertyToWatchlist(data: InsertWatchlistProperty): Promise<WatchlistProperty> {
    const [created] = await db.insert(watchlistProperties).values(data).returning();
    return created;
  }

  async removePropertyFromWatchlist(watchlistId: string, propertyId: string): Promise<void> {
    await db
      .delete(watchlistProperties)
      .where(
        and(
          eq(watchlistProperties.watchlistId, watchlistId),
          eq(watchlistProperties.propertyId, propertyId)
        )
      );
  }

  // Alert operations
  async getAlerts(userId: string): Promise<Alert[]> {
    return await db
      .select()
      .from(alerts)
      .where(eq(alerts.userId, userId))
      .orderBy(desc(alerts.createdAt));
  }

  async createAlert(alert: InsertAlert): Promise<Alert> {
    const [created] = await db.insert(alerts).values(alert).returning();
    return created;
  }

  async updateAlert(id: string, alert: Partial<InsertAlert>): Promise<Alert | undefined> {
    const [updated] = await db
      .update(alerts)
      .set(alert)
      .where(eq(alerts.id, id))
      .returning();
    return updated;
  }

  async deleteAlert(id: string, userId: string): Promise<void> {
    await db
      .delete(alerts)
      .where(and(eq(alerts.id, id), eq(alerts.userId, userId)));
  }

  // Notification operations
  async getNotifications(userId: string): Promise<Notification[]> {
    return await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, userId))
      .orderBy(desc(notifications.createdAt))
      .limit(50);
  }

  async createNotification(notification: InsertNotification): Promise<Notification> {
    const [created] = await db.insert(notifications).values(notification).returning();
    return created;
  }

  async markNotificationRead(id: string): Promise<void> {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(eq(notifications.id, id));
  }

  // Comps operations
  async getComps(propertyId: string): Promise<(Comp & { property: Property })[]> {
    try {
      const versioned = await db.execute(sql`
        SELECT member.id, comp_set.subject_id, sale.property_id AS comp_property_id,
          member.weight, member.adjustment, sale.sale_price, comp_set.created_at
        FROM comparable_sets_v2 comp_set
        JOIN current_published_dataset version ON version.id = comp_set.dataset_version_id
        JOIN comparable_members_v2 member ON member.comparable_set_id = comp_set.id
        JOIN sales sale ON sale.id = member.sale_id
        JOIN properties ON properties.id = sale.property_id
        WHERE comp_set.subject_type = 'property' AND comp_set.subject_id = ${propertyId}
          AND ${publicPropertyPredicate()}
        ORDER BY member.weight DESC, sale.sale_date DESC
      `);
      if (versioned.rows.length > 0) {
        const compProperties = await db.select().from(properties).where(inArray(properties.id, versioned.rows.map(row => row.comp_property_id)));
        const propertiesById = new Map(compProperties.map(property => [property.id, property]));
        return versioned.rows.map((value: any) => ({
          id: value.id,
          subjectPropertyId: value.subject_id,
          compPropertyId: value.comp_property_id,
          similarityScore: Number(value.weight) * 100,
          sqftAdjustment: Number(value.adjustment || 0),
          ageAdjustment: null,
          bedsAdjustment: null,
          adjustedPrice: Math.round(Number(value.sale_price) * (1 + Number(value.adjustment || 0))),
          computedAt: new Date(value.created_at),
          property: propertiesById.get(value.comp_property_id)!,
        }));
      }
      const published = await db.execute(sql`SELECT id FROM current_published_dataset LIMIT 1`);
      if (published.rows.length > 0) return [];
    } catch (error) {
      if (!isMissingVersionedSchema(error) && !(error instanceof Error && /comparable_sets_v2|comparable_members_v2/i.test(error.message))) throw error;
    }
    const result = await db
      .select()
      .from(comps)
      .innerJoin(properties, eq(comps.compPropertyId, properties.id))
      .where(eq(comps.subjectPropertyId, propertyId))
      .orderBy(desc(comps.similarityScore));

    return result.map((r) => ({
      ...r.comps,
      property: r.properties,
    }));
  }

  async createComp(comp: InsertComp): Promise<Comp> {
    const [created] = await db.insert(comps).values(comp).returning();
    return created;
  }

  // Data source operations
  async getDataSources(): Promise<DataSource[]> {
    return await db.select().from(dataSources).orderBy(dataSources.name);
  }

  async createDataSource(source: InsertDataSource): Promise<DataSource> {
    const [created] = await db.insert(dataSources).values(source).returning();
    return created;
  }

  // AI chat operations
  async getAiChats(userId: string): Promise<AiChat[]> {
    return await db
      .select()
      .from(aiChats)
      .where(eq(aiChats.userId, userId))
      .orderBy(desc(aiChats.createdAt))
      .limit(100);
  }

  async createAiChat(chat: InsertAiChat): Promise<AiChat> {
    const [created] = await db.insert(aiChats).values(chat).returning();
    return created;
  }

  // Up and coming ZIP codes
  async getUpAndComingZips(state?: string, limit = 25): Promise<UpAndComingZip[]> {
    const published = await publishedUpAndComing(state, limit);
    if (published !== null) return published;
    // Get ZIP-level market aggregates with trend data
    const conditions = [
      eq(marketAggregates.geoType, "zip"),
      isNotNull(marketAggregates.trend12m),
      gte(marketAggregates.transactionCount, 5),
      gte(marketAggregates.medianPrice, 50_000),
      lte(marketAggregates.medianPrice, 20_000_000),
    ];

    if (state) {
      conditions.push(eq(marketAggregates.state, state));
    }

    const zipAggregates = await db
      .select()
      .from(marketAggregates)
      .where(and(...conditions));

    // Get property counts and avg opportunity scores per ZIP
    const propertyStats = await db
      .select({
        zipCode: properties.zipCode,
        city: sql<string>`json_group_array(${properties.city})`,
        state: properties.state,
        propertyCount: sql<number>`CAST(count(*) AS INTEGER)`,
        avgOpportunityScore: sql<number>`CAST(round(avg(${properties.opportunityScore})) AS INTEGER)`,
        avgLat: sql<number>`avg(${properties.latitude})`,
        avgLng: sql<number>`avg(${properties.longitude})`,
      })
      .from(properties)
      .where(and(
        publicOpportunityPropertyPredicate(),
        state ? eq(properties.state, state) : sql`true`,
      ))
      .groupBy(properties.zipCode, properties.state);

    // Combine data and calculate trend scores
    const zipMap = new Map<string, {
      aggregate: typeof zipAggregates[0];
      stats: typeof propertyStats[0] | null;
    }>();

    // ZIP text alone is not a geography key. State must participate in every
    // match so a corrupt or duplicated ZIP cannot borrow another state's city,
    // property count, coordinates, or opportunity score.
    for (const agg of zipAggregates) {
      if (!agg.state || !/^[0-9]{5}$/.test(agg.geoId)) continue;
      const inferredState = inferTriStateFromZip(agg.geoId);
      if (inferredState && inferredState !== agg.state) continue;
      zipMap.set(`${agg.state}:${agg.geoId}`, { aggregate: agg, stats: null });
    }

    // Match property stats
    for (const stat of propertyStats) {
      const existing = zipMap.get(`${stat.state}:${stat.zipCode}`);
      if (existing) {
        existing.stats = { ...stat, city: mostFrequent(stat.city) || "" };
      }
    }

    // Calculate trend scores and rank
    const results: UpAndComingZip[] = [];

    const entries = Array.from(zipMap.entries());
    for (const [, data] of entries) {
      const { aggregate, stats } = data;
      const zipCode = aggregate.geoId;

      // A ranking must lead to a usable, public screener destination.
      if (!stats || stats.propertyCount <= 0 || stats.state !== aggregate.state) continue;

      // Calculate momentum
      const trend12m = aggregate.trend12m || 0;
      const trend6m = aggregate.trend6m || 0;
      const trend3m = aggregate.trend3m || 0;

      let momentum: "accelerating" | "steady" | "decelerating";
      if (trend3m > trend6m && trend6m > 0) {
        momentum = "accelerating";
      } else if (trend3m < trend6m * 0.5 || trend3m < 0) {
        momentum = "decelerating";
      } else {
        momentum = "steady";
      }

      // Calculate composite trend score (0-100)
      // Components:
      // - trend12m: up to 40 points (capped at 20% annual growth = 40 points)
      // - acceleration bonus: up to 20 points (based on absolute improvement in momentum)
      // - opportunity score: up to 25 points
      // - transaction volume: up to 15 points

      const trend12mScore = Math.min(40, (trend12m / 20) * 40);

      // Use absolute delta for acceleration (avoid division by small numbers)
      // 5% improvement in 6m vs 12m trend = full 20 points
      const accelerationDelta = trend6m - trend12m;
      const accelerationScore = accelerationDelta > 0
        ? Math.min(20, (accelerationDelta / 5) * 20)
        : 0;

      const avgOppScore = stats?.avgOpportunityScore || 50;
      const oppScoreComponent = (avgOppScore / 100) * 25;

      const txCount = aggregate.transactionCount || 0;
      const volumeScore = Math.min(15, (txCount / 50) * 15);

      const trendScore = Math.round(
        trend12mScore + accelerationScore + oppScoreComponent + volumeScore
      );

      results.push({
        zipCode,
        city: stats.city || aggregate.geoName,
        state: aggregate.state,
        trendScore: Math.min(100, Math.max(0, trendScore)),
        trend12m: aggregate.trend12m,
        trend6m: aggregate.trend6m,
        trend3m: aggregate.trend3m,
        medianPrice: aggregate.medianPrice,
        medianPricePerSqft: aggregate.medianPricePerSqft,
        transactionCount: aggregate.transactionCount,
        avgOpportunityScore: stats.avgOpportunityScore || null,
        propertyCount: stats.propertyCount,
        momentum,
        latitude: null,
        longitude: null,
      });
    }

    // Prefer genuinely rising markets. If no rising markets are currently
    // published, return the best verified market records instead of an empty
    // page; their trend and momentum labels remain visible and truthful.
    results.sort((a, b) => b.trendScore - a.trendScore);
    const rising = results.filter((result) => Number(result.trend12m || 0) > 0);
    return (rising.length > 0 ? rising : results).slice(0, limit);
  }

  // NYC Deep Coverage - Property Signals
  async getPropertySignals(propertyId: string): Promise<PropertySignalSummary | undefined> {
    const [signals] = await db
      .select()
      .from(propertySignalSummary)
      .where(eq(propertySignalSummary.propertyId, propertyId));
    return signals;
  }

  async getPropertySignalsByBbl(bbl: string): Promise<PropertySignalSummary | undefined> {
    const [signals] = await db
      .select()
      .from(propertySignalSummary)
      .where(eq(propertySignalSummary.bbl, bbl));
    return signals;
  }

  async createOrUpdatePropertySignals(signals: InsertPropertySignalSummary): Promise<PropertySignalSummary> {
    const existing = await this.getPropertySignals(signals.propertyId);
    if (existing) {
      const [updated] = await db
        .update(propertySignalSummary)
        .set({ ...signals, updatedAt: new Date() })
        .where(eq(propertySignalSummary.propertyId, signals.propertyId))
        .returning();
      return updated;
    }
    const [created] = await db.insert(propertySignalSummary).values(signals).returning();
    return created;
  }

  async getPropertiesWithDeepCoverage(geoType: string, geoId: string, limit = 50): Promise<(Property & { signals?: PropertySignalSummary })[]> {
    const conditions = [];

    if (geoType === "zip") {
      conditions.push(eq(properties.zipCode, geoId));
    } else if (geoType === "city") {
      conditions.push(eq(properties.city, geoId));
    } else if (geoType === "county") {
      conditions.push(eq(properties.county, geoId));
    } else if (geoType === "neighborhood") {
      conditions.push(eq(properties.neighborhood, geoId));
    }

    // Only NYC properties with state = 'NY' and borough cities
    conditions.push(eq(properties.state, "NY"));
    conditions.push(
      or(
        eq(properties.city, "Manhattan"),
        eq(properties.city, "Brooklyn"),
        eq(properties.city, "Bronx"),
        eq(properties.city, "Queens"),
        eq(properties.city, "Staten Island")
      )
    );

    const result = await db
      .select({
        property: properties,
        signals: propertySignalSummary,
      })
      .from(properties)
      .leftJoin(propertySignalSummary, eq(properties.id, propertySignalSummary.propertyId))
      .where(and(...conditions))
      .limit(limit);

    return result.map((r) => ({
      ...r.property,
      signals: r.signals || undefined,
    }));
  }

  async getDeepCoverageCounts(geoType: string, geoId: string): Promise<{ totalProperties: number; withSignals: number }> {
    const conditions = [];

    if (geoType === "zip") {
      conditions.push(eq(properties.zipCode, geoId));
    } else if (geoType === "city") {
      conditions.push(eq(properties.city, geoId));
    } else if (geoType === "county") {
      conditions.push(eq(properties.county, geoId));
    } else if (geoType === "neighborhood") {
      conditions.push(eq(properties.neighborhood, geoId));
    }

    // Only NYC properties with state = 'NY' and borough cities
    conditions.push(eq(properties.state, "NY"));
    conditions.push(
      or(
        eq(properties.city, "Manhattan"),
        eq(properties.city, "Brooklyn"),
        eq(properties.city, "Bronx"),
        eq(properties.city, "Queens"),
        eq(properties.city, "Staten Island")
      )
    );

    // Count total properties in the geography
    const [totalResult] = await db
      .select({ count: sql<number>`CAST(count(*) AS INTEGER)` })
      .from(properties)
      .where(and(...conditions));

    // Count properties with signal summaries
    const [withSignalsResult] = await db
      .select({ count: sql<number>`CAST(count(*) AS INTEGER)` })
      .from(properties)
      .innerJoin(propertySignalSummary, eq(properties.id, propertySignalSummary.propertyId))
      .where(and(...conditions));

    return {
      totalProperties: totalResult?.count || 0,
      withSignals: withSignalsResult?.count || 0,
    };
  }

  async getHomepageStats(): Promise<HomepageStats> {
    const environment = process.env.DATABASE_ENV || "production";
    let publication;
    try {
      publication = await db.execute(sql`
        SELECT id, published_at FROM current_published_dataset
        WHERE environment = ${environment}
        ORDER BY published_at DESC LIMIT 1
      `);
    } catch (error) {
      if (environment !== "production") throw error;
      console.error("Homepage publication check failed; serving dated last-known counts:", error);
      const { datasetVersionId: _version, ...snapshot } = publishedHomepageSnapshot;
      return { ...snapshot, snapshotStatus: "last_known" };
    }
    const published = publication.rows[0] as { id?: string; published_at?: string } | undefined;
    const publishedAt = published?.published_at;
    if (!publishedAt) throw new Error("No published dataset is available for homepage statistics");

    if (environment === "production" && published.id === publishedHomepageSnapshot.datasetVersionId) {
      const { datasetVersionId: _version, ...snapshot } = publishedHomepageSnapshot;
      return snapshot;
    }

    const [saleBackedUnits, [propertiesCount], [salesCount], marketSnapshots, dataFeeds] = await Promise.all([
      this.getUnitCountForSitemapEligible(),
      db.select({ count: sql<number>`CAST(count(*) AS INTEGER)` })
        .from(properties)
        .where(publicPropertyPredicate()),
      db.select({ count: sql<number>`CAST(count(*) AS INTEGER)` })
        .from(sales)
        .where(and(
          gte(sales.salePrice, 50_000),
          or(
            isNotNull(sales.matchMethod),
            isNotNull(sales.rawBlock),
            isNotNull(sales.unitBbl),
            isNotNull(sales.baseBbl),
          ),
        )),
      db.execute(sql`
        SELECT CAST(COUNT(*) AS INTEGER) AS count FROM current_market_snapshots
        WHERE dataset_version_id = (SELECT id FROM current_published_dataset
          WHERE environment = ${environment} ORDER BY published_at DESC LIMIT 1)
      `),
      db.execute(sql`
        SELECT CAST(COUNT(*) AS INTEGER) AS count FROM source_catalog
        WHERE active = 1 AND redistribution_status = 'approved'
      `),
    ]);

    return {
      publishedAt,
      snapshotStatus: "current",
      saleBackedUnits,
      publicProperties: Number(propertiesCount?.count || 0),
      recordedSaleRows: Number(salesCount?.count || 0),
      publishedMarketSnapshots: Number((marketSnapshots.rows[0] as { count?: number } | undefined)?.count || 0),
      approvedDataFeeds: Number((dataFeeds.rows[0] as { count?: number } | undefined)?.count || 0),
    };
  }

  async getPlatformStats(): Promise<{
    properties: number;
    sales: number;
    marketAggregates: number;
    comps: number;
    aiChats: number;
    dataSources: number;
  }> {
    const [propertiesCount] = await db
      .select({ count: sql<number>`CAST(count(*) AS INTEGER)` })
      .from(properties)
      .where(publicPropertyPredicate());

    const [salesCount] = await db
      .select({ count: sql<number>`CAST(count(*) AS INTEGER)` })
      .from(sales)
      .where(and(
        gte(sales.salePrice, 50_000),
        or(
          isNotNull(sales.matchMethod),
          isNotNull(sales.rawBlock),
          isNotNull(sales.unitBbl),
          isNotNull(sales.baseBbl),
        ),
      ));

    const [marketAggregatesCount] = await db
      .select({ count: sql<number>`CAST(count(*) AS INTEGER)` })
      .from(marketAggregates)
      .where(and(
        gte(marketAggregates.transactionCount, 1),
        gte(marketAggregates.medianPrice, 50_000),
        lte(marketAggregates.medianPrice, 20_000_000),
      ));

    const [compsCount] = await db
      .select({ count: sql<number>`CAST(count(*) AS INTEGER)` })
      .from(comps);

    const [aiChatsCount] = await db
      .select({ count: sql<number>`CAST(count(*) AS INTEGER)` })
      .from(aiChats);

    const [dataSourcesCount] = await db
      .select({ count: sql<number>`CAST(count(*) AS INTEGER)` })
      .from(dataSources);

    return {
      properties: propertiesCount?.count || 0,
      sales: salesCount?.count || 0,
      marketAggregates: marketAggregatesCount?.count || 0,
      comps: compsCount?.count || 0,
      aiChats: aiChatsCount?.count || 0,
      dataSources: dataSourcesCount?.count || 0,
    };
  }

  // API Key operations
  async getApiKey(id: string): Promise<ApiKey | undefined> {
    const [key] = await db.select().from(apiKeys).where(eq(apiKeys.id, id));
    return key;
  }

  async getApiKeyByPrefix(prefix: string): Promise<ApiKey | undefined> {
    const [key] = await db.select().from(apiKeys).where(eq(apiKeys.prefix, prefix));
    return key;
  }

  async getApiKeysByLastFour(lastFour: string): Promise<ApiKey[]> {
    return await db
      .select()
      .from(apiKeys)
      .where(and(eq(apiKeys.lastFour, lastFour), eq(apiKeys.status, "active")));
  }

  async getApiKeysForUser(userId: string): Promise<ApiKey[]> {
    return await db
      .select()
      .from(apiKeys)
      .where(eq(apiKeys.userId, userId))
      .orderBy(desc(apiKeys.createdAt));
  }

  async createApiKey(apiKey: InsertApiKey): Promise<ApiKey> {
    const [newKey] = await db
      .insert(apiKeys)
      .values(apiKey)
      .returning();
    return newKey;
  }

  async updateApiKey(id: string, data: Partial<InsertApiKey>): Promise<ApiKey | undefined> {
    const [updated] = await db
      .update(apiKeys)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(apiKeys.id, id))
      .returning();
    return updated;
  }

  async revokeApiKey(id: string): Promise<void> {
    await db
      .update(apiKeys)
      .set({ status: "revoked", updatedAt: new Date() })
      .where(eq(apiKeys.id, id));
  }

  async incrementApiKeyUsage(id: string): Promise<void> {
    await db
      .update(apiKeys)
      .set({
        lastUsedAt: new Date(),
        requestCount: sql`${apiKeys.requestCount} + 1`,
        updatedAt: new Date()
      })
      .where(eq(apiKeys.id, id));
  }

  // Saved Search operations
  async getSavedSearches(userId: string): Promise<SavedSearch[]> {
    return await db
      .select()
      .from(savedSearches)
      .where(eq(savedSearches.userId, userId))
      .orderBy(desc(savedSearches.createdAt));
  }

  async getSavedSearch(id: string): Promise<SavedSearch | undefined> {
    const [search] = await db
      .select()
      .from(savedSearches)
      .where(eq(savedSearches.id, id));
    return search;
  }

  async createSavedSearch(search: InsertSavedSearch): Promise<SavedSearch> {
    const [newSearch] = await db
      .insert(savedSearches)
      .values(search)
      .returning();
    return newSearch;
  }

  async updateSavedSearch(id: string, userId: string, data: Partial<InsertSavedSearch>): Promise<SavedSearch | undefined> {
    const [updated] = await db
      .update(savedSearches)
      .set({ ...data, updatedAt: new Date() })
      .where(and(eq(savedSearches.id, id), eq(savedSearches.userId, userId)))
      .returning();
    return updated;
  }

  async deleteSavedSearch(id: string, userId: string): Promise<void> {
    await db
      .delete(savedSearches)
      .where(and(eq(savedSearches.id, id), eq(savedSearches.userId, userId)));
  }

  async getActiveSavedSearchesByFrequency(frequency: string): Promise<SavedSearch[]> {
    return await db
      .select()
      .from(savedSearches)
      .where(
        and(
          eq(savedSearches.frequency, frequency),
          eq(savedSearches.isActive, true),
          eq(savedSearches.emailEnabled, true)
        )
      );
  }

  async updateSavedSearchMatchCount(id: string, count: number): Promise<void> {
    await db
      .update(savedSearches)
      .set({ matchCount: count, lastRunAt: new Date(), updatedAt: new Date() })
      .where(eq(savedSearches.id, id));
  }

  // Property Change operations
  async createPropertyChange(change: InsertPropertyChange): Promise<PropertyChange> {
    const [newChange] = await db
      .insert(propertyChanges)
      .values(change)
      .returning();
    return newChange;
  }

  async getUnprocessedChanges(forDigest: boolean, limit = 1000): Promise<PropertyChange[]> {
    const processedColumn = forDigest
      ? propertyChanges.processedForDigest
      : propertyChanges.processedForInstant;

    return await db
      .select()
      .from(propertyChanges)
      .where(eq(processedColumn, false))
      .orderBy(desc(propertyChanges.changedAt))
      .limit(limit);
  }

  async markChangesProcessed(ids: string[], forDigest: boolean): Promise<void> {
    if (ids.length === 0) return;

    const updateData = forDigest
      ? { processedForDigest: true }
      : { processedForInstant: true };

    await db
      .update(propertyChanges)
      .set(updateData)
      .where(inArray(propertyChanges.id, ids));
  }

  async getRecentChangesForProperty(propertyId: string, since: Date): Promise<PropertyChange[]> {
    return await db
      .select()
      .from(propertyChanges)
      .where(
        and(
          eq(propertyChanges.propertyId, propertyId),
          gte(propertyChanges.changedAt, since)
        )
      )
      .orderBy(desc(propertyChanges.changedAt));
  }

  // Saved Search Notification operations
  async createSavedSearchNotification(notification: InsertSavedSearchNotification): Promise<SavedSearchNotification> {
    const [newNotification] = await db
      .insert(savedSearchNotifications)
      .values(notification)
      .returning();
    return newNotification;
  }

  async getRecentNotificationsForSearch(searchId: string, limit = 10): Promise<SavedSearchNotification[]> {
    return await db
      .select()
      .from(savedSearchNotifications)
      .where(eq(savedSearchNotifications.savedSearchId, searchId))
      .orderBy(desc(savedSearchNotifications.createdAt))
      .limit(limit);
  }

  // Condo Units search
  async searchCondoUnits(params: {
    borough?: string;
    zipCode?: string;
    baseBbl?: string;
    query?: string;
    unitTypes?: string[];
    limit?: number;
  }): Promise<Array<{
    unitBbl: string;
    baseBbl: string | null;
    unitDesignation: string | null;
    unitTypeHint: string | null;
    buildingDisplayAddress: string | null;
    unitDisplayAddress: string | null;
    borough: string | null;
    zipCode: string | null;
    latitude: number | null;
    longitude: number | null;
  }>> {
    const { borough, zipCode, baseBbl, query, unitTypes, limit = 50 } = params;

    const conditions: any[] = [publicCondoUnitPredicate()];

    if (borough) {
      conditions.push(eq(condoUnits.borough, borough));
    }

    if (zipCode) {
      conditions.push(eq(condoUnits.zipCode, zipCode));
    }

    if (baseBbl) {
      conditions.push(eq(condoUnits.baseBbl, baseBbl));
    }

    if (query) {
      conditions.push(
        or(
          like(condoUnits.unitDesignation, `%${query}%`),
          like(condoUnits.buildingDisplayAddress, `%${query}%`),
          like(condoUnits.unitDisplayAddress, `%${query}%`)
        )
      );
    }

    if (unitTypes && unitTypes.length > 0) {
      conditions.push(inArray(condoUnits.unitTypeHint, unitTypes));
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const results = await db
      .select({
        unitBbl: condoUnits.unitBbl,
        baseBbl: condoUnits.baseBbl,
        unitDesignation: condoUnits.unitDesignation,
        unitTypeHint: condoUnits.unitTypeHint,
        buildingDisplayAddress: condoUnits.buildingDisplayAddress,
        unitDisplayAddress: condoUnits.unitDisplayAddress,
        borough: condoUnits.borough,
        zipCode: condoUnits.zipCode,
        latitude: condoUnits.latitude,
        longitude: condoUnits.longitude,
      })
      .from(condoUnits)
      .where(whereClause)
      .limit(limit);

    return results;
  }

  // Building and Unit sales queries
  async getSalesForBuilding(baseBbl: string, limit = 50): Promise<Array<{
    id: string;
    unitBbl: string | null;
    salePrice: number;
    saleDate: Date;
    rawAddress: string | null;
    rawAptNumber: string | null;
  }>> {
    const results = await db
      .select({
        id: sales.id,
        unitBbl: sales.unitBbl,
        salePrice: sales.salePrice,
        saleDate: sales.saleDate,
        rawAddress: sales.rawAddress,
        rawAptNumber: sales.rawAptNumber,
      })
      .from(sales)
      .where(eq(sales.baseBbl, baseBbl))
      .orderBy(desc(sales.saleDate))
      .limit(limit);

    return results;
  }

  async getSalesForUnit(unitBbl: string): Promise<Array<{
    id: string;
    salePrice: number;
    saleDate: Date;
    rawAddress: string | null;
    rawAptNumber: string | null;
  }>> {
    const results = await db
      .select({
        id: sales.id,
        salePrice: sales.salePrice,
        saleDate: sales.saleDate,
        rawAddress: sales.rawAddress,
        rawAptNumber: sales.rawAptNumber,
      })
      .from(sales)
      .where(eq(sales.unitBbl, unitBbl))
      .orderBy(desc(sales.saleDate));

    return results;
  }

  // Buildings operations
  async getBuilding(baseBbl: string): Promise<Building | undefined> {
    const [building] = await db
      .select()
      .from(buildings)
      .where(eq(buildings.baseBbl, baseBbl));
    return building;
  }

  async getBuildingsWithUnits(limit = 50, offset = 0): Promise<Building[]> {
    return await db
      .select()
      .from(buildings)
      .where(gte(buildings.unitCount, 1))
      .orderBy(desc(buildings.unitCount))
      .limit(limit)
      .offset(offset);
  }

  async upsertBuilding(building: InsertBuilding): Promise<Building> {
    const [result] = await db
      .insert(buildings)
      .values(building)
      .onConflictDoUpdate({
        target: buildings.baseBbl,
        set: {
          displayAddress: building.displayAddress,
          bin: building.bin,
          latitude: building.latitude,
          longitude: building.longitude,
          borough: building.borough,
          zipCode: building.zipCode,
          unitCount: building.unitCount,
          residentialUnitCount: building.residentialUnitCount,
          updatedAt: sql`(strftime('%Y-%m-%dT%H:%M:%f', 'now') || '000Z')`,
        },
      })
      .returning();
    return result;
  }

  async getBuildingInsights(baseBbl: string) {
    const median = (arr: number[]): number => {
      if (arr.length === 0) return 0;
      const sorted = [...arr].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 0
        ? Math.round((sorted[mid - 1] + sorted[mid]) / 2)
        : sorted[mid];
    };

    const allSales = await db
      .select({
        salePrice: sales.salePrice,
        saleDate: sales.saleDate,
      })
      .from(sales)
      .where(eq(sales.baseBbl, baseBbl))
      .orderBy(desc(sales.saleDate));

    const prices = allSales.map((s) => s.salePrice);
    const salesStats = {
      totalSales: allSales.length,
      avgPrice: prices.length
        ? Math.round(prices.reduce((a, b) => a + b, 0) / prices.length)
        : null,
      medianPrice: prices.length ? median(prices) : null,
      minPrice: prices.length ? Math.min(...prices) : null,
      maxPrice: prices.length ? Math.max(...prices) : null,
      lastSaleDate: allSales[0]?.saleDate?.toISOString() || null,
      lastSalePrice: allSales[0]?.salePrice ?? null,
    };

    const byYear = new Map<number, number[]>();
    for (const s of allSales) {
      const y = s.saleDate.getFullYear();
      if (!byYear.has(y)) byYear.set(y, []);
      byYear.get(y)!.push(s.salePrice);
    }
    const yearlyTrend = Array.from(byYear.entries())
      .map(([year, ps]) => ({
        year,
        count: ps.length,
        medianPrice: median(ps),
        minPrice: Math.min(...ps),
        maxPrice: Math.max(...ps),
      }))
      .sort((a, b) => a.year - b.year);

    const mixRows = await db
      .select({
        unitTypeHint: condoUnits.unitTypeHint,
        n: sql<number>`CAST(count(*) AS INTEGER)`,
      })
      .from(condoUnits)
      .where(eq(condoUnits.baseBbl, baseBbl))
      .groupBy(condoUnits.unitTypeHint);

    const unitMix = {
      residential: 0,
      parking: 0,
      storage: 0,
      commercial: 0,
      other: 0,
    };
    for (const r of mixRows) {
      const key = (r.unitTypeHint || "other").toLowerCase();
      if (key in unitMix) (unitMix as any)[key] += Number(r.n);
      else unitMix.other += Number(r.n);
    }

    const [b] = await db
      .select({ zipCode: buildings.zipCode })
      .from(buildings)
      .where(eq(buildings.baseBbl, baseBbl));

    let areaContext: {
      geoType: "zip" | null;
      geoId: string | null;
      medianPrice: number | null;
      vsAreaPct: number | null;
    } = { geoType: null, geoId: null, medianPrice: null, vsAreaPct: null };

    if (b?.zipCode) {
      const [agg] = await db
        .select({ medianPrice: marketAggregates.medianPrice })
        .from(marketAggregates)
        .where(
          and(
            eq(marketAggregates.geoType, "zip"),
            eq(marketAggregates.geoId, b.zipCode),
          ),
        )
        .limit(1);
      const areaMedian = agg?.medianPrice ?? null;
      const vsArea =
        areaMedian && salesStats.medianPrice
          ? Math.round(
              ((salesStats.medianPrice - areaMedian) / areaMedian) * 1000,
            ) / 10
          : null;
      areaContext = {
        geoType: "zip",
        geoId: b.zipCode,
        medianPrice: areaMedian,
        vsAreaPct: vsArea,
      };
    }

    return { salesStats, yearlyTrend, unitMix, areaContext };
  }

  async getCondoUnit(unitBbl: string): Promise<{
    unitBbl: string;
    baseBbl: string;
    unitDesignation: string | null;
    unitTypeHint: string | null;
    buildingDisplayAddress: string | null;
    unitDisplayAddress: string | null;
    borough: string | null;
    zipCode: string | null;
    latitude: number | null;
    longitude: number | null;
    beds: number | null;
    baths: number | null;
    sqft: number | null;
  } | undefined> {
    const [unit] = await db
      .select({
        unitBbl: condoUnits.unitBbl,
        baseBbl: condoUnits.baseBbl,
        unitDesignation: condoUnits.unitDesignation,
        unitTypeHint: condoUnits.unitTypeHint,
        buildingDisplayAddress: condoUnits.buildingDisplayAddress,
        unitDisplayAddress: condoUnits.unitDisplayAddress,
        borough: condoUnits.borough,
        zipCode: condoUnits.zipCode,
        latitude: condoUnits.latitude,
        longitude: condoUnits.longitude,
        beds: condoUnits.beds,
        baths: condoUnits.baths,
        sqft: condoUnits.sqft,
      })
      .from(condoUnits)
      .where(and(eq(condoUnits.unitBbl, unitBbl), publicCondoUnitPredicate()));
    return unit;
  }

  async getCondoUnitsForBuilding(baseBbl: string, params?: {
    unitTypes?: string[];
    limit?: number;
    offset?: number;
  }): Promise<Array<{
    unitBbl: string;
    unitDesignation: string | null;
    unitTypeHint: string | null;
    unitDisplayAddress: string | null;
  }>> {
    const { unitTypes, limit = 50, offset = 0 } = params || {};

    const conditions = [eq(condoUnits.baseBbl, baseBbl), publicCondoUnitPredicate()];

    if (unitTypes && unitTypes.length > 0) {
      conditions.push(inArray(condoUnits.unitTypeHint, unitTypes));
    }

    return await db
      .select({
        unitBbl: condoUnits.unitBbl,
        unitDesignation: condoUnits.unitDesignation,
        unitTypeHint: condoUnits.unitTypeHint,
        unitDisplayAddress: condoUnits.unitDisplayAddress,
      })
      .from(condoUnits)
      .where(and(...conditions))
      .orderBy(condoUnits.unitDesignation)
      .limit(limit)
      .offset(offset);
  }

  async getUnitOpportunityData(unitBbl: string): Promise<{
    unitBbl: string;
    baseBbl: string;
    unitSales: Array<{ salePrice: number; saleDate: Date }>;
    buildingSales: Array<{ salePrice: number; saleDate: Date }>;
    buildingMedianPrice: number | null;
    buildingAvgPricePerYear: Array<{
      year: number;
      avgPrice: number;
      medianPrice: number;
      minPrice: number;
      maxPrice: number;
      saleCount: number;
      yoyPct: number | null;
    }>;
    buildingTrendSummary: {
      threeYearPct: number | null;
      lastYearPct: number | null;
      direction: "up" | "down" | "flat";
    } | null;
    lastSalePrice: number | null;
    lastSaleDate: Date | null;
    opportunityScore: number | null;
    scoreBreakdown: {
      vsMedian: number;
      trend: number;
      recency: number;
    } | null;
  } | null> {
    const unit = await this.getCondoUnit(unitBbl);
    if (!unit) return null;

    const unitSalesData = await db
      .select({
        salePrice: sales.salePrice,
        saleDate: sales.saleDate,
      })
      .from(sales)
      .where(eq(sales.unitBbl, unitBbl))
      .orderBy(desc(sales.saleDate));

    const buildingSalesData = await db
      .select({
        salePrice: sales.salePrice,
        saleDate: sales.saleDate,
      })
      .from(sales)
      .where(eq(sales.baseBbl, unit.baseBbl))
      .orderBy(desc(sales.saleDate))
      .limit(100);

    // Filter out unreasonable prices (likely whole-building or commercial sales)
    // Only include residential-range prices between $50K and $10M
    const residentialPrices = buildingSalesData
      .map(s => s.salePrice)
      .filter(p => p >= 50000 && p <= 10000000)
      .sort((a, b) => a - b);

    const buildingMedianPrice = residentialPrices.length > 0
      ? residentialPrices[Math.floor(residentialPrices.length / 2)]
      : null;

    const yearlyPrices: Record<number, number[]> = {};
    buildingSalesData.forEach(s => {
      // Apply same residential-range filter for trend stats
      if (s.salePrice < 50000 || s.salePrice > 10000000) return;
      const year = new Date(s.saleDate).getFullYear();
      if (!yearlyPrices[year]) yearlyPrices[year] = [];
      yearlyPrices[year].push(s.salePrice);
    });

    const yearlyAggregates = Object.entries(yearlyPrices)
      .map(([year, prices]) => {
        const sorted = [...prices].sort((a, b) => a - b);
        const avg = Math.round(prices.reduce((a, b) => a + b, 0) / prices.length);
        const median = sorted[Math.floor(sorted.length / 2)];
        return {
          year: parseInt(year),
          avgPrice: avg,
          medianPrice: median,
          minPrice: sorted[0],
          maxPrice: sorted[sorted.length - 1],
          saleCount: prices.length,
        };
      })
      .sort((a, b) => a.year - b.year); // ascending for YoY computation

    // Compute YoY % using median (more robust than avg)
    const buildingAvgPricePerYear = yearlyAggregates
      .map((curr, idx) => {
        const prev = idx > 0 ? yearlyAggregates[idx - 1] : null;
        const yoyPct = prev && prev.medianPrice > 0
          ? Math.round(((curr.medianPrice - prev.medianPrice) / prev.medianPrice) * 1000) / 10
          : null;
        return { ...curr, yoyPct };
      })
      .reverse(); // back to descending (newest first) for display

    // Building trend summary: last-year and 3-year change in median
    let buildingTrendSummary: {
      threeYearPct: number | null;
      lastYearPct: number | null;
      direction: "up" | "down" | "flat";
    } | null = null;
    if (yearlyAggregates.length >= 2) {
      const newest = yearlyAggregates[yearlyAggregates.length - 1];
      const prev = yearlyAggregates[yearlyAggregates.length - 2];
      const threeAgo = yearlyAggregates.length >= 4
        ? yearlyAggregates[yearlyAggregates.length - 4]
        : yearlyAggregates[0];
      const lastYearPct = prev.medianPrice > 0
        ? Math.round(((newest.medianPrice - prev.medianPrice) / prev.medianPrice) * 1000) / 10
        : null;
      const threeYearPct = threeAgo.medianPrice > 0
        ? Math.round(((newest.medianPrice - threeAgo.medianPrice) / threeAgo.medianPrice) * 1000) / 10
        : null;
      const direction: "up" | "down" | "flat" =
        (lastYearPct ?? 0) > 1 ? "up" : (lastYearPct ?? 0) < -1 ? "down" : "flat";
      buildingTrendSummary = { threeYearPct, lastYearPct, direction };
    }

    const lastSale = unitSalesData[0];
    const lastSalePrice = lastSale?.salePrice || null;
    const lastSaleDate = lastSale?.saleDate || null;

    let opportunityScore: number | null = null;
    let scoreBreakdown: { vsMedian: number; trend: number; recency: number } | null = null;

    if (lastSalePrice && buildingMedianPrice) {
      const priceDiff = (buildingMedianPrice - lastSalePrice) / buildingMedianPrice;
      const vsMedianScore = Math.min(40, Math.max(0, priceDiff * 100));

      let trendScore = 20;
      if (buildingAvgPricePerYear.length >= 2) {
        const recent = buildingAvgPricePerYear[0];
        const older = buildingAvgPricePerYear[1];
        const growth = (recent.avgPrice - older.avgPrice) / older.avgPrice;
        trendScore = Math.min(30, Math.max(0, growth * 100));
      }

      let recencyScore = 10;
      if (lastSaleDate) {
        const daysSinceLastSale = (Date.now() - new Date(lastSaleDate).getTime()) / (1000 * 60 * 60 * 24);
        if (daysSinceLastSale < 180) recencyScore = 30;
        else if (daysSinceLastSale < 365) recencyScore = 25;
        else if (daysSinceLastSale < 730) recencyScore = 20;
        else recencyScore = 10;
      }

      opportunityScore = Math.round(vsMedianScore + trendScore + recencyScore);
      scoreBreakdown = {
        vsMedian: Math.round(vsMedianScore),
        trend: Math.round(trendScore),
        recency: Math.round(recencyScore),
      };
    }

    return {
      unitBbl,
      baseBbl: unit.baseBbl,
      unitSales: unitSalesData,
      buildingSales: buildingSalesData,
      buildingMedianPrice,
      buildingAvgPricePerYear,
      buildingTrendSummary,
      lastSalePrice,
      lastSaleDate,
      opportunityScore,
      scoreBreakdown,
    };
  }

  async getTopUnitOpportunities(params?: {
    borough?: string;
    limit?: number;
    priceMin?: number;
    priceMax?: number;
    opportunityScoreMin?: number;
  }): Promise<Array<{
    unitBbl: string;
    baseBbl: string;
    slug: string | null;
    unitDesignation: string | null;
    unitDisplayAddress: string | null;
    buildingDisplayAddress: string | null;
    borough: string | null;
    zipCode: string | null;
    latitude: number | null;
    longitude: number | null;
    lastSalePrice: number;
    lastSaleDate: Date;
    opportunityScore: number;
    scoreDrivers: Array<{ label: string; value: string; impact: "positive" | "neutral" | "negative" }>;
    buildingMedianPrice: number | null;
    buildingSalesCount: number;
  }>> {
    const { borough, limit = 20, priceMin, priceMax, opportunityScoreMin } = params || {};

    const conditions = [
      eq(condoUnits.unitTypeHint, "residential"),
      isNotNull(sales.salePrice),
    ];

    if (borough) {
      conditions.push(eq(condoUnits.borough, borough));
    }

    if (priceMin) {
      conditions.push(gte(sales.salePrice, priceMin));
    }

    if (priceMax) {
      conditions.push(lte(sales.salePrice, priceMax));
    }

    const unitsWithSales = await db
      .select({
        unitBbl: condoUnits.unitBbl,
        baseBbl: condoUnits.baseBbl,
        slug: condoUnits.slug,
        unitDesignation: condoUnits.unitDesignation,
        unitDisplayAddress: condoUnits.unitDisplayAddress,
        buildingDisplayAddress: condoUnits.buildingDisplayAddress,
        borough: condoUnits.borough,
        zipCode: condoUnits.zipCode,
        latitude: condoUnits.latitude,
        longitude: condoUnits.longitude,
        lastSalePrice: sql<number>`MAX(${sales.salePrice})`,
        lastSaleDate: sql<Date>`MAX(${sales.saleDate})`,
      })
      .from(condoUnits)
      .innerJoin(sales, eq(sales.unitBbl, condoUnits.unitBbl))
      .where(and(...conditions))
      .groupBy(
        condoUnits.unitBbl,
        condoUnits.baseBbl,
        condoUnits.slug,
        condoUnits.unitDesignation,
        condoUnits.unitDisplayAddress,
        condoUnits.buildingDisplayAddress,
        condoUnits.borough,
        condoUnits.zipCode,
        condoUnits.latitude,
        condoUnits.longitude
      )
      .orderBy(desc(sql`MAX(${sales.saleDate})`))
      .limit(limit * 2);

    const results: Array<{
      unitBbl: string;
      baseBbl: string;
      slug: string | null;
      unitDesignation: string | null;
      unitDisplayAddress: string | null;
      buildingDisplayAddress: string | null;
      borough: string | null;
      zipCode: string | null;
      latitude: number | null;
      longitude: number | null;
      lastSalePrice: number;
      lastSaleDate: Date;
      opportunityScore: number;
      scoreDrivers: Array<{ label: string; value: string; impact: "positive" | "neutral" | "negative" }>;
      buildingMedianPrice: number | null;
      buildingSalesCount: number;
    }> = [];

    const evaluateUnit = async (unit: typeof unitsWithSales[number]) => {
      const oppData = await this.getUnitOpportunityData(unit.unitBbl);
      if (oppData && oppData.opportunityScore !== null && oppData.opportunityScore !== undefined) {
        if (opportunityScoreMin && oppData.opportunityScore < opportunityScoreMin) {
          return null;
        }
        const scoreDrivers: Array<{ label: string; value: string; impact: "positive" | "neutral" | "negative" }> = [];

        if (oppData.buildingMedianPrice && oppData.lastSalePrice) {
          const pctBelowMedian = ((oppData.buildingMedianPrice - oppData.lastSalePrice) / oppData.buildingMedianPrice) * 100;
          if (pctBelowMedian > 5) {
            scoreDrivers.push({
              label: "Below building median",
              value: `${Math.round(pctBelowMedian)}% below`,
              impact: "positive",
            });
          } else if (pctBelowMedian < -5) {
            scoreDrivers.push({
              label: "Above building median",
              value: `${Math.abs(Math.round(pctBelowMedian))}% above`,
              impact: "negative",
            });
          }
        }

        const buildingSalesCount = oppData.buildingSales.length;
        if (buildingSalesCount >= 8) {
          scoreDrivers.push({
            label: "High liquidity",
            value: `${buildingSalesCount} sales in building`,
            impact: "positive",
          });
        } else if (buildingSalesCount >= 4) {
          scoreDrivers.push({
            label: "Moderate activity",
            value: `${buildingSalesCount} sales in building`,
            impact: "neutral",
          });
        }

        if (oppData.lastSaleDate) {
          const daysSinceSale = (Date.now() - new Date(oppData.lastSaleDate).getTime()) / (1000 * 60 * 60 * 24);
          if (daysSinceSale < 180) {
            scoreDrivers.push({
              label: "Recent sale",
              value: `${Math.round(daysSinceSale)} days ago`,
              impact: "positive",
            });
          }
        }

        return {
          unitBbl: unit.unitBbl,
          baseBbl: unit.baseBbl,
          slug: unit.slug,
          unitDesignation: unit.unitDesignation,
          unitDisplayAddress: unit.unitDisplayAddress,
          buildingDisplayAddress: unit.buildingDisplayAddress,
          borough: unit.borough,
          zipCode: unit.zipCode,
          latitude: unit.latitude,
          longitude: unit.longitude,
          lastSalePrice: Number(unit.lastSalePrice),
          lastSaleDate: new Date(unit.lastSaleDate),
          opportunityScore: oppData.opportunityScore,
          scoreDrivers,
          buildingMedianPrice: oppData.buildingMedianPrice,
          buildingSalesCount,
        };
      }
      return null;
    };

    // A unit score currently needs three related reads. Evaluate a small batch
    // concurrently so the Worker does not serialize dozens of Neon round trips,
    // while keeping concurrency bounded to protect the database.
    const batchSize = 6;
    for (let index = 0; index < unitsWithSales.length && results.length < limit; index += batchSize) {
      const batch = unitsWithSales.slice(index, index + batchSize);
      const evaluated = await Promise.all(batch.map(evaluateUnit));
      for (const opportunity of evaluated) {
        if (opportunity) results.push(opportunity);
        if (results.length >= limit) break;
      }
    }

    return results.sort((a, b) => b.opportunityScore - a.opportunityScore).slice(0, limit);
  }

  // Unit slug operations
  async getCondoUnitBySlug(slug: string): Promise<{
    unitBbl: string;
    baseBbl: string;
    slug: string | null;
    unitDesignation: string | null;
    unitTypeHint: string | null;
    buildingDisplayAddress: string | null;
    unitDisplayAddress: string | null;
    borough: string | null;
    zipCode: string | null;
    latitude: number | null;
    longitude: number | null;
  } | undefined> {
    const [unit] = await db
      .select({
        unitBbl: condoUnits.unitBbl,
        baseBbl: condoUnits.baseBbl,
        slug: condoUnits.slug,
        unitDesignation: condoUnits.unitDesignation,
        unitTypeHint: condoUnits.unitTypeHint,
        buildingDisplayAddress: condoUnits.buildingDisplayAddress,
        unitDisplayAddress: condoUnits.unitDisplayAddress,
        borough: condoUnits.borough,
        zipCode: condoUnits.zipCode,
        latitude: condoUnits.latitude,
        longitude: condoUnits.longitude,
      })
      .from(condoUnits)
      .where(and(eq(condoUnits.slug, slug), publicCondoUnitPredicate()))
      .limit(1);
    return unit;
  }

  async getCondoUnitBySuffix(suffix: string): Promise<{
    unitBbl: string;
    baseBbl: string;
    slug: string | null;
    unitDesignation: string | null;
    unitTypeHint: string | null;
    buildingDisplayAddress: string | null;
    unitDisplayAddress: string | null;
    borough: string | null;
    zipCode: string | null;
    latitude: number | null;
    longitude: number | null;
  } | undefined> {
    // Search for units where the last 6 chars of unitBbl match the suffix
    const [unit] = await db
      .select({
        unitBbl: condoUnits.unitBbl,
        baseBbl: condoUnits.baseBbl,
        slug: condoUnits.slug,
        unitDesignation: condoUnits.unitDesignation,
        unitTypeHint: condoUnits.unitTypeHint,
        buildingDisplayAddress: condoUnits.buildingDisplayAddress,
        unitDisplayAddress: condoUnits.unitDisplayAddress,
        borough: condoUnits.borough,
        zipCode: condoUnits.zipCode,
        latitude: condoUnits.latitude,
        longitude: condoUnits.longitude,
      })
      .from(condoUnits)
      .where(and(sql`substr(${condoUnits.unitBbl}, -6) = ${suffix}`, publicCondoUnitPredicate()))
      .limit(1);
    return unit;
  }

  async getCondoUnitBySuffixAndBorough(suffix: string, borough: string): Promise<{
    unitBbl: string;
    baseBbl: string;
    slug: string | null;
    unitDesignation: string | null;
    unitTypeHint: string | null;
    buildingDisplayAddress: string | null;
    unitDisplayAddress: string | null;
    borough: string | null;
    zipCode: string | null;
    latitude: number | null;
    longitude: number | null;
  } | undefined> {
    // Normalize borough: remove spaces for comparison (handles "Staten Island" vs "statenisland")
    const boroughNormalized = borough.toLowerCase().replace(/\s+/g, '');

    const [unit] = await db
      .select({
        unitBbl: condoUnits.unitBbl,
        baseBbl: condoUnits.baseBbl,
        slug: condoUnits.slug,
        unitDesignation: condoUnits.unitDesignation,
        unitTypeHint: condoUnits.unitTypeHint,
        buildingDisplayAddress: condoUnits.buildingDisplayAddress,
        unitDisplayAddress: condoUnits.unitDisplayAddress,
        borough: condoUnits.borough,
        zipCode: condoUnits.zipCode,
        latitude: condoUnits.latitude,
        longitude: condoUnits.longitude,
      })
      .from(condoUnits)
      .where(
        and(
          sql`substr(${condoUnits.unitBbl}, -6) = ${suffix}`,
          sql`LOWER(REPLACE(${condoUnits.borough}, ' ', '')) = ${boroughNormalized}`,
          publicCondoUnitPredicate(),
        )
      )
      .limit(1);
    return unit;
  }

  async getCondoUnitBySuffix9(suffix: string, borough: string): Promise<{
    unitBbl: string;
    baseBbl: string;
    slug: string | null;
    unitDesignation: string | null;
    unitTypeHint: string | null;
    buildingDisplayAddress: string | null;
    unitDisplayAddress: string | null;
    borough: string | null;
    zipCode: string | null;
    latitude: number | null;
    longitude: number | null;
  } | undefined> {
    // Normalize borough: remove spaces for comparison (handles "Staten Island" vs "statenisland")
    const boroughNormalized = borough.toLowerCase().replace(/\s+/g, '');

    const [unit] = await db
      .select({
        unitBbl: condoUnits.unitBbl,
        baseBbl: condoUnits.baseBbl,
        slug: condoUnits.slug,
        unitDesignation: condoUnits.unitDesignation,
        unitTypeHint: condoUnits.unitTypeHint,
        buildingDisplayAddress: condoUnits.buildingDisplayAddress,
        unitDisplayAddress: condoUnits.unitDisplayAddress,
        borough: condoUnits.borough,
        zipCode: condoUnits.zipCode,
        latitude: condoUnits.latitude,
        longitude: condoUnits.longitude,
      })
      .from(condoUnits)
      .where(
        and(
          sql`substr(${condoUnits.unitBbl}, -9) = ${suffix}`,
          sql`LOWER(REPLACE(${condoUnits.borough}, ' ', '')) = ${boroughNormalized}`,
          publicCondoUnitPredicate(),
        )
      )
      .limit(1);
    return unit;
  }

  async updateUnitSlug(unitBbl: string, slug: string): Promise<void> {
    await db
      .update(condoUnits)
      .set({ slug, updatedAt: new Date() })
      .where(eq(condoUnits.unitBbl, unitBbl));
  }

  // Unit sitemap operations
  // Publish only units with an exact unit-level sale. A building-level sale is
  // useful context but does not make every unit in that building index-worthy.
  async getUnitCountForSitemapEligible(): Promise<number> {
    const result: any = await db.execute(sql`
      SELECT CAST(COUNT(*) AS INTEGER) AS count
      FROM condo_units cu
      WHERE ${publicUnitPageSql("cu")}
    `);
    return Number(result.rows?.[0]?.count || 0);
  }

  async getUnitsForSitemapEligible(limit: number, offset: number): Promise<Array<{
    unitBbl: string;
    slug: string | null;
    unitDesignation: string | null;
    buildingDisplayAddress: string | null;
    borough: string | null;
    contentUpdatedAt: Date | null;
  }>> {
    const result: any = await db.execute(sql`
      SELECT cu.unit_bbl, cu.slug, cu.unit_designation,
             cu.building_display_address, cu.borough,
             MAX(COALESCE(cu.updated_at, ''), COALESCE((
               SELECT MAX(COALESCE(s.created_at, s.sale_date)) FROM sales s
               WHERE s.unit_bbl = cu.unit_bbl
                 AND s.sale_price BETWEEN 100000 AND 100000000
                 AND (s.source_id IS NOT NULL OR s.match_method IS NOT NULL
                   OR s.raw_block IS NOT NULL OR s.raw_lot IS NOT NULL)
             ), '')) AS content_updated_at
      FROM condo_units cu
      WHERE ${publicUnitPageSql("cu")}
      ORDER BY cu.unit_bbl
      LIMIT ${limit} OFFSET ${offset}
    `);
    return (result.rows || []).map((r: any) => ({
      unitBbl: r.unit_bbl,
      slug: r.slug,
      unitDesignation: r.unit_designation,
      buildingDisplayAddress: r.building_display_address,
      borough: r.borough,
      contentUpdatedAt: r.content_updated_at ? new Date(r.content_updated_at) : null,
    }));
  }

  async getUnitCountForSitemap(): Promise<number> {
    const [result] = await db
      .select({ count: sql<number>`count(*)` })
      .from(condoUnits)
      .where(eq(condoUnits.unitTypeHint, "residential"));
    return Number(result?.count || 0);
  }

  async getUnitsForSitemapPaginated(limit: number, offset: number): Promise<Array<{
    unitBbl: string;
    slug: string | null;
    unitDesignation: string | null;
    buildingDisplayAddress: string | null;
    borough: string | null;
  }>> {
    return await db
      .select({
        unitBbl: condoUnits.unitBbl,
        slug: condoUnits.slug,
        unitDesignation: condoUnits.unitDesignation,
        buildingDisplayAddress: condoUnits.buildingDisplayAddress,
        borough: condoUnits.borough,
      })
      .from(condoUnits)
      .where(eq(condoUnits.unitTypeHint, "residential"))
      .orderBy(condoUnits.unitBbl)
      .limit(limit)
      .offset(offset);
  }
}

export const storage = new DatabaseStorage();
