import { PRO_PRICING_PATH } from "@shared/subscriptionPlans";
import { opportunityScreenerCopy } from "@shared/publicCoverageCopy";
import { SEO } from "@/components/SEO";
import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useSearch, useLocation } from "wouter";
import { Filter, Grid, List, SortDesc, Download, TrendingUp, X, Crown, Lock, Home, Building2, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { AppLayout } from "@/components/layouts";
import { FilterPanel } from "@/components/FilterPanel";
import { PropertyCard } from "@/components/PropertyCard";
import { UnitOpportunityCard } from "@/components/UnitOpportunityCard";
import { LoadingState } from "@/components/LoadingState";
import { EmptyState } from "@/components/EmptyState";
import { ProBadge, PremiumBadge } from "@/components/UpgradePrompt";
import { SaveSearchDialog } from "@/components/SaveSearchDialog";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { useSubscription } from "@/hooks/useSubscription";
import type { Property, ScreenerFilters } from "@shared/schema";

const defaultFilters: ScreenerFilters = {};

interface ScoreDriver {
  label: string;
  value: string;
  impact: "positive" | "neutral" | "negative";
}

interface UnitOpportunity {
  unitBbl: string;
  baseBbl: string;
  unitDesignation: string | null;
  unitDisplayAddress: string | null;
  buildingDisplayAddress: string | null;
  borough: string | null;
  zipCode: string | null;
  lastSalePrice: number;
  lastSaleDate: string;
  opportunityScore: number;
  scoreDrivers?: ScoreDriver[];
  buildingMedianPrice?: number | null;
  buildingSalesCount?: number;
}

function getBuildingScoreDrivers(property: Property): ScoreDriver[] {
  const drivers: ScoreDriver[] = [];
  
  if (property.opportunityScore && property.opportunityScore >= 75) {
    drivers.push({
      label: "High opportunity score",
      value: `${property.opportunityScore}/100`,
      impact: "positive",
    });
  }
  
  if (property.pricePerSqft && property.pricePerSqft < 300) {
    drivers.push({
      label: "Attractive price per sqft",
      value: `$${property.pricePerSqft}/sqft`,
      impact: "positive",
    });
  }
  
  if (property.confidenceLevel === "High") {
    drivers.push({
      label: "High confidence estimate",
      value: "Strong data coverage",
      impact: "positive",
    });
  } else if (property.confidenceLevel === "Medium") {
    drivers.push({
      label: "Moderate confidence",
      value: "Good data coverage",
      impact: "neutral",
    });
  }
  
  return drivers;
}

export default function OpportunityScreener() {
  const { toast } = useToast();
  const { isAuthenticated } = useAuth();
  const { isPro, isPremium, isFree } = useSubscription();
  const searchString = useSearch();
  
  const [urlInitialized, setUrlInitialized] = useState(false);
  const [filters, setFilters] = useState<ScreenerFilters>(defaultFilters);
  const [sortBy, setSortBy] = useState("score");
  const [viewMode, setViewMode] = useState<"grid" | "list">("grid");
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [, navigate] = useLocation();
  const [entityType, setEntityType] = useState<"properties" | "units">("units");

  useEffect(() => {
    const params = new URLSearchParams(searchString);
    const zipCodes = params.get("zipCodes");
    const state = params.get("state");
    const cities = params.get("cities");
    if (zipCodes || state || cities) {
      const urlFilters: ScreenerFilters = {};
      if (zipCodes) urlFilters.zipCodes = zipCodes.split(",");
      if (state && ["NY", "NJ", "CT"].includes(state)) urlFilters.state = state as "NY" | "NJ" | "CT";
      if (cities) urlFilters.cities = cities.split(",");
      setFilters(urlFilters);
      setEntityType("properties");
    }
    setUrlInitialized(true);
  }, []);

  interface ScreenerResponse {
    properties: Property[];
    limited: boolean;
    visibleCount: number;
    hiddenCount: number;
    message?: string;
    matchMode?: "exact" | "broadened" | "platform_fallback";
    requestedGeography?: { type: string; id?: string; ids?: string[]; state?: string };
    effectiveGeography?: { type: string; id?: string; ids?: string[]; name?: string };
    fallbackReason?: string | null;
  }

  const {
    data: screenerData,
    isLoading,
    isError: propertiesError,
    isFetching: propertiesFetching,
    refetch: refetchProperties,
  } = useQuery<ScreenerResponse>({
    queryKey: [
      "/api/properties/screener", 
      filters.state || "", 
      filters.zipCodes?.join(",") || "",
      filters.cities?.join(",") || "",
      filters.propertyTypes?.join(",") || "",
      filters.priceMin?.toString() || "",
      filters.priceMax?.toString() || "",
      filters.opportunityScoreMin?.toString() || "",
      filters.bedsBands?.join(",") || "",
      filters.bathsBands?.join(",") || "",
      filters.yearBuiltBands?.join(",") || "",
      sortBy
    ],
    queryFn: async () => {
      const params = new URLSearchParams();
      if (filters.state) params.append("state", filters.state);
      if (filters.zipCodes?.length) params.append("zipCodes", filters.zipCodes.join(","));
      if (filters.cities?.length) params.append("cities", filters.cities.join(","));
      if (filters.propertyTypes?.length) {
        params.append("propertyTypes", filters.propertyTypes.join(","));
      }
      if (filters.priceMin) params.append("priceMin", filters.priceMin.toString());
      if (filters.priceMax) params.append("priceMax", filters.priceMax.toString());
      if (filters.opportunityScoreMin) params.append("opportunityScoreMin", filters.opportunityScoreMin.toString());
      if (filters.bedsBands?.length) {
        params.append("bedsBands", filters.bedsBands.join(","));
      }
      if (filters.bathsBands?.length) {
        params.append("bathsBands", filters.bathsBands.join(","));
      }
      if (filters.yearBuiltBands?.length) {
        params.append("yearBuiltBands", filters.yearBuiltBands.join(","));
      }
      
      const res = await fetch(`/api/properties/screener?${params.toString()}`, {
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Failed to fetch properties");
      return res.json();
    },
    enabled: urlInitialized,
    refetchOnMount: "always",
  });

  const properties = screenerData?.properties;
  const isLimited = screenerData?.limited;
  const visibleCount = screenerData?.visibleCount ?? 3;
  const hiddenCount = screenerData?.hiddenCount ?? 0;
  const geographyLabel = (geography?: ScreenerResponse["requestedGeography"] | ScreenerResponse["effectiveGeography"]) => {
    if (!geography) return "the selected geography";
    if ("name" in geography && geography.name) return geography.name;
    if (geography.ids?.length) return geography.ids.join(", ");
    if (geography.id) return geography.id;
    if ("state" in geography && geography.state) return geography.state;
    return "the Tri-State area";
  };

  const {
    data: unitsData,
    isLoading: unitsLoading,
    isError: unitsError,
    isFetching: unitsFetching,
    refetch: refetchUnits,
  } = useQuery<{
    units: UnitOpportunity[];
    count: number;
  }>({
    queryKey: [
      "/api/units/top-opportunities",
      filters.priceMin?.toString() || "",
      filters.priceMax?.toString() || "",
      filters.opportunityScoreMin?.toString() || "",
    ],
    queryFn: async () => {
      const params = new URLSearchParams({ limit: "30" });
      if (filters.priceMin) params.append("priceMin", filters.priceMin.toString());
      if (filters.priceMax) params.append("priceMax", filters.priceMax.toString());
      if (filters.opportunityScoreMin) params.append("opportunityScoreMin", filters.opportunityScoreMin.toString());
      
      const res = await fetch(`/api/units/top-opportunities?${params.toString()}`, {
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Failed to fetch units");
      return res.json();
    },
    enabled: entityType === "units",
    refetchOnMount: "always",
  });

  const handleResetFilters = () => {
    setFilters(defaultFilters);
  };

  const handleExportResults = async () => {
    if (!isAuthenticated || isFree) {
      navigate(PRO_PRICING_PATH);
      return;
    }
    
    setIsExporting(true);
    try {
      const params = new URLSearchParams({ format: "csv" });
      if (filters.state) params.append("state", filters.state);
      if (filters.zipCodes?.length) params.append("zipCodes", filters.zipCodes.join(","));
      if (filters.cities?.length) params.append("cities", filters.cities.join(","));
      if (filters.propertyTypes?.length) params.append("propertyTypes", filters.propertyTypes.join(","));
      if (filters.priceMin) params.append("priceMin", filters.priceMin.toString());
      if (filters.priceMax) params.append("priceMax", filters.priceMax.toString());
      if (filters.opportunityScoreMin) params.append("opportunityScoreMin", filters.opportunityScoreMin.toString());
      
      const response = await fetch(`/api/export/opportunities?${params.toString()}`, {
        credentials: "include",
      });
      
      if (!response.ok) throw new Error("Export failed");
      
      const blob = await response.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "opportunities-export.csv";
      document.body.appendChild(a);
      a.click();
      window.URL.revokeObjectURL(url);
      document.body.removeChild(a);
      
      toast({
        title: "Export successful",
        description: `${properties?.length || 0} properties exported to CSV.`,
      });
    } catch (error) {
      toast({
        title: "Export failed",
        description: "Unable to export results. Please try again.",
        variant: "destructive",
      });
    } finally {
      setIsExporting(false);
    }
  };

  const activeFilterCount = Object.values(filters).filter(
    (v) => v !== undefined && (Array.isArray(v) ? v.length > 0 : true)
  ).length;

  return (
    <AppLayout showSearch={false}>
      <SEO
        title={opportunityScreenerCopy.title}
        description={opportunityScreenerCopy.description}
        canonicalUrl="https://realtorsdashboard.com/investment-opportunities"
      />
      <div className="flex h-[calc(100vh-4rem)]">
        <aside className="hidden w-80 flex-shrink-0 border-r lg:block">
          <FilterPanel
            filters={filters}
            onChange={setFilters}
            onReset={handleResetFilters}
            entityType={entityType}
          />
        </aside>

        <main className="flex-1 overflow-auto">
          <div className="sticky top-0 z-10 border-b bg-background px-4 py-4 md:px-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-2">
                <h1 className="text-xl font-semibold">{opportunityScreenerCopy.h1}</h1>
                <p className="max-w-2xl text-sm text-muted-foreground" data-testid="text-screener-proof">
                  {opportunityScreenerCopy.intro}
                </p>
                <Tabs value={entityType} onValueChange={(v) => setEntityType(v as "properties" | "units")}>
                  <TabsList data-testid="tabs-entity-type">
                    <TabsTrigger value="units" data-testid="tab-units">
                      <Home className="h-4 w-4 mr-1.5" />
                      Units (Verified Sales)
                    </TabsTrigger>
                    <TabsTrigger value="properties" data-testid="tab-properties">
                      <Building2 className="h-4 w-4 mr-1.5" />
                      Buildings (Estimated)
                    </TabsTrigger>
                  </TabsList>
                </Tabs>
                <p className="text-sm text-muted-foreground">
                  {entityType === "properties" ? (
                    <>
                      {propertiesError ? "Property results unavailable" : `${properties?.length || 0} properties found`}
                      {!propertiesError && isLimited && (
                        <span className="ml-2 text-amber-600 dark:text-amber-400">
                          (showing {visibleCount} of {properties?.length || 0})
                        </span>
                      )}
                    </>
                  ) : (
                    <>{unitsError ? "Unit results unavailable" : `${unitsData?.count || 0} unit opportunities found`}</>
                  )}
                  {entityType === "properties" && propertiesFetching && !isLoading ? <span className="ml-2">Refreshing…</span> : null}
                  {entityType === "units" && unitsFetching && !unitsLoading ? <span className="ml-2">Refreshing…</span> : null}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <Sheet open={mobileFiltersOpen} onOpenChange={setMobileFiltersOpen}>
                  <SheetTrigger asChild>
                    <Button variant="outline" className="lg:hidden" data-testid="button-mobile-filters">
                      <Filter className="mr-2 h-4 w-4" />
                      Filters
                      {activeFilterCount > 0 && (
                        <Badge variant="secondary" className="ml-2">
                          {activeFilterCount}
                        </Badge>
                      )}
                    </Button>
                  </SheetTrigger>
                  <SheetContent side="left" className="w-80 p-0">
                    <SheetHeader className="p-4 border-b">
                      <SheetTitle>Filters</SheetTitle>
                    </SheetHeader>
                    <FilterPanel
                      filters={filters}
                      onChange={setFilters}
                      onReset={handleResetFilters}
                      entityType={entityType}
                    />
                  </SheetContent>
                </Sheet>

                <Select value={sortBy} onValueChange={setSortBy}>
                  <SelectTrigger className="w-[180px]" data-testid="select-sort">
                    <SortDesc className="mr-2 h-4 w-4" />
                    <SelectValue placeholder="Sort by" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="score">Opportunity Score</SelectItem>
                    <SelectItem value="price-asc">Price: Low to High</SelectItem>
                    <SelectItem value="price-desc">Price: High to Low</SelectItem>
                    <SelectItem value="sqft">Price per Sqft</SelectItem>
                    <SelectItem value="date">Recently Added</SelectItem>
                  </SelectContent>
                </Select>

                <div className="hidden items-center rounded-lg border p-1 md:flex">
                  <Button
                    variant={viewMode === "grid" ? "secondary" : "ghost"}
                    size="icon"
                    className="h-8 w-8"
                    onClick={() => setViewMode("grid")}
                    data-testid="button-grid-view"
                  >
                    <Grid className="h-4 w-4" />
                  </Button>
                  <Button
                    variant={viewMode === "list" ? "secondary" : "ghost"}
                    size="icon"
                    className="h-8 w-8"
                    onClick={() => setViewMode("list")}
                    data-testid="button-list-view"
                  >
                    <List className="h-4 w-4" />
                  </Button>
                </div>

                <Button 
                  variant="outline" 
                  onClick={handleExportResults}
                  disabled={isExporting}
                  data-testid="button-export-results"
                >
                  <Download className="mr-2 h-4 w-4" />
                  {isExporting ? "Exporting..." : "Export"}
                </Button>

                {isAuthenticated && (
                  <SaveSearchDialog 
                    filters={filters} 
                    matchCount={properties?.length}
                  />
                )}
              </div>
            </div>

            {activeFilterCount > 0 && (
              <div className="mt-4 flex flex-wrap gap-2">
                {filters.state && (
                  <Badge variant="secondary" className="gap-1">
                    State: {filters.state}
                    <button
                      onClick={() => setFilters({ ...filters, state: undefined })}
                      className="ml-1 rounded-full hover:bg-muted"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </Badge>
                )}
                {filters.zipCodes?.map((zip) => (
                  <Badge key={zip} variant="secondary" className="gap-1">
                    ZIP: {zip}
                    <button
                      onClick={() =>
                        setFilters({
                          ...filters,
                          zipCodes: filters.zipCodes?.filter((z) => z !== zip),
                        })
                      }
                      className="ml-1 rounded-full hover:bg-muted"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </Badge>
                ))}
                {filters.cities?.map((city) => (
                  <Badge key={city} variant="secondary" className="gap-1">
                    City: {city}
                    <button
                      onClick={() =>
                        setFilters({
                          ...filters,
                          cities: filters.cities?.filter((c) => c !== city),
                        })
                      }
                      className="ml-1 rounded-full hover:bg-muted"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </Badge>
                ))}
                {filters.propertyTypes?.map((type) => (
                  <Badge key={type} variant="secondary" className="gap-1">
                    {type}
                    <button
                      onClick={() =>
                        setFilters({
                          ...filters,
                          propertyTypes: filters.propertyTypes?.filter((t) => t !== type),
                        })
                      }
                      className="ml-1 rounded-full hover:bg-muted"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </Badge>
                ))}
                {filters.bedsBands?.map((band) => (
                  <Badge key={band} variant="secondary" className="gap-1">
                    {band} beds
                    <button
                      onClick={() =>
                        setFilters({
                          ...filters,
                          bedsBands: filters.bedsBands?.filter((b) => b !== band),
                        })
                      }
                      className="ml-1 rounded-full hover:bg-muted"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </Badge>
                ))}
                {(filters.priceMin || filters.priceMax) && (
                  <Badge variant="secondary" className="gap-1">
                    ${((filters.priceMin || 0) / 1000).toFixed(0)}K - ${((filters.priceMax || 5000000) / 1000).toFixed(0)}K
                    <button
                      onClick={() =>
                        setFilters({ ...filters, priceMin: undefined, priceMax: undefined })
                      }
                      className="ml-1 rounded-full hover:bg-muted"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </Badge>
                )}
                {filters.opportunityScoreMin && (
                  <Badge variant="secondary" className="gap-1">
                    Score: {filters.opportunityScoreMin}+
                    <button
                      onClick={() =>
                        setFilters({ ...filters, opportunityScoreMin: undefined })
                      }
                      className="ml-1 rounded-full hover:bg-muted"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </Badge>
                )}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleResetFilters}
                  className="h-6 text-xs"
                  data-testid="button-clear-all-filters"
                >
                  Clear all
                </Button>
              </div>
            )}
          </div>

          <div className="p-4 md:p-6">
            {entityType === "properties" && screenerData?.matchMode && screenerData.matchMode !== "exact" && (
              <div className="mb-4 flex items-start gap-3 rounded-lg border border-amber-300/70 bg-amber-50 p-4 text-sm text-amber-950 dark:border-amber-800 dark:bg-amber-950/30 dark:text-amber-100" data-testid="screener-fallback-notice">
                <Info className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <p className="font-medium">Showing the closest verified opportunities</p>
                  <p className="mt-1 opacity-90">
                    No published properties matched {geographyLabel(screenerData.requestedGeography)} exactly.
                    {screenerData.effectiveGeography ? ` Results were broadened to ${geographyLabel(screenerData.effectiveGeography)}.` : " The most relevant platform-wide results are shown instead."}
                  </p>
                </div>
              </div>
            )}
            {entityType === "units" ? (
              unitsLoading ? (
                <LoadingState type="skeleton-cards" count={6} />
              ) : unitsError ? (
                <EmptyState
                  icon={<Home className="h-8 w-8" />}
                  title="Unit opportunities are temporarily unavailable"
                  description="The verified-sales feed did not respond after multiple attempts. This is not a zero-results answer."
                  action={{ label: "Retry unit results", onClick: () => { void refetchUnits(); } }}
                />
              ) : unitsData?.units && unitsData.units.length > 0 ? (
                <div
                  className={
                    viewMode === "grid"
                      ? "grid gap-6 md:grid-cols-2 xl:grid-cols-3"
                      : "space-y-4"
                  }
                >
                  {unitsData.units.map((unit) => (
                    <UnitOpportunityCard 
                      key={unit.unitBbl} 
                      unit={unit} 
                      viewMode={viewMode}
                    />
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={<Home className="h-8 w-8" />}
                  title="No unit opportunities found"
                  description="We're analyzing condo units for investment opportunities. Check back soon for new opportunities."
                />
              )
            ) : isLoading ? (
              <LoadingState type="skeleton-cards" count={6} />
            ) : propertiesError ? (
              <EmptyState
                icon={<Building2 className="h-8 w-8" />}
                title="Property results are temporarily unavailable"
                description="The published-property feed did not respond after multiple attempts. Your filters have been preserved."
                action={{ label: "Retry property results", onClick: () => { void refetchProperties(); } }}
              />
            ) : properties && properties.length > 0 ? (
                <>
                  <div
                    className={
                      viewMode === "grid"
                        ? "grid gap-6 md:grid-cols-2 xl:grid-cols-3"
                        : "space-y-4"
                    }
                  >
                    <div className="col-span-full mb-2 rounded-md border bg-muted/30 p-4" data-testid="screener-context-copy">
                      <h2 className="mb-1 text-sm font-semibold text-foreground">Why these properties appear here</h2>
                      <p className="text-sm text-muted-foreground">
                        Each opportunity is ranked using pricing, comparable-sales, liquidity, and local market signals. Use the score as a starting point, then review the details behind the recommendation.
                      </p>
                    </div>
                    {properties.slice(0, visibleCount).map((property) => (
                      <PropertyCard key={property.id} property={property} />
                    ))}
                    {isLimited && !isPro && !isPremium && properties.slice(visibleCount).map((property, index) => (
                      <div 
                        key={property.id} 
                        className="relative overflow-hidden rounded-lg"
                        data-testid={`card-property-blurred-${index}`}
                        aria-hidden="true"
                      >
                        <div className="blur-sm pointer-events-none select-none" tabIndex={-1}>
                          <PropertyCard property={property} scoreDrivers={getBuildingScoreDrivers(property)} />
                        </div>
                        <div className="absolute inset-0 flex flex-col items-center justify-center bg-background/60 backdrop-blur-sm">
                          <Lock className="h-8 w-8 text-muted-foreground mb-2" />
                          <span className="text-sm font-medium text-muted-foreground">Locked</span>
                        </div>
                      </div>
                    ))}
                    {!isLimited && properties.slice(visibleCount).map((property) => (
                      <PropertyCard key={property.id} property={property} />
                    ))}
                  </div>
                  {isLimited && hiddenCount > 0 && !isPro && !isPremium && (
                    <div className="mt-8 rounded-lg border border-primary/20 bg-primary/5 p-6 text-center">
                      <Lock className="mx-auto h-10 w-10 text-primary mb-3" />
                      <h3 className="text-lg font-semibold">
                        Unlock {hiddenCount} more undervalued properties in this area with Pro
                      </h3>
                      <p className="mt-2 text-muted-foreground">
                        You're seeing the top 3 results. Upgrade to access all {properties.length} properties and unlock advanced filters.
                      </p>
                      <Button
                        className="mt-4"
                        onClick={() => navigate(PRO_PRICING_PATH)}
                        data-testid="button-upgrade-screener"
                      >
                        <Crown className="mr-2 h-4 w-4" />
                        Unlock Unlimited Deals
                      </Button>
                    </div>
                  )}
                </>
            ) : (
              <EmptyState
                icon={<TrendingUp className="h-8 w-8" />}
                title="No properties found"
                description="Try adjusting your filters to see more results. We're continuously adding new properties to our database."
                action={{
                  label: "Reset Filters",
                  onClick: handleResetFilters,
                }}
              />
            )}
          </div>
        </main>
      </div>
      
    </AppLayout>
  );
}
