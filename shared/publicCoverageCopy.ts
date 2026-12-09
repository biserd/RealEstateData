export const nycRollingSalesUrl = "https://www.nyc.gov/site/finance/property/property-rolling-sales-data.page";

export const pricePerSqftCalculator = {
  title: "NYC Price per Square Foot Calculator",
  description: "Calculate a NYC property's price per square foot using its price and interior area. See a worked example and how to choose comparable sales.",
  formula: "Divide the property price by its interior square footage. A $900,000 condo with 750 interior square feet costs $1,200 per square foot.",
  coverage: "A ZIP-level comparison requires verified interior area for comparable sales. Use the recorded sale prices in the ZIP Market Snapshot to research local transactions.",
} as const;

export const aboutCoverageMeta = {
  title: "About Realtors Dashboard | U.S. Housing Data",
  description: "How Realtors Dashboard publishes U.S. housing market data, Florida residential sales, and verified NYC property and condo records.",
  h1: "About Realtors Dashboard",
} as const;

export const coverageFaqMeta = {
  title: "Housing Data and Product FAQ | Realtors Dashboard",
  description: "Find out where Realtors Dashboard has housing market and recorded sales data, how it is updated, and how the product and subscriptions work.",
  h1: "Realtors Dashboard FAQ",
} as const;

export const coverageQuestions = [
  {
    question: "What is Realtors Dashboard?",
    answer: "Realtors Dashboard publishes U.S. housing market data, Florida recorded residential sales, and NYC property and condo records with comparable sales where available.",
  },
  {
    question: "Which areas do you cover?",
    answer: "The housing market directory covers all 50 states and Washington, DC. Florida has qualifying recorded residential sales in all 67 counties. New York City has verified property and condo sale records, ZIP benchmarks, and comparable sales where published.",
  },
  {
    question: "How accurate is your data?",
    answer: "Each dataset has a source and reporting period. Florida sale dates are reported by month. National median values, asking prices, and price indexes measure different things. NYC comparable sales show the sample size where available.",
  },
];

export const dataCoverage = {
  title: "Real Estate Data Coverage",
  metaTitle: "Real Estate Data Coverage and Sources | Realtors Dashboard",
  metaDescription: "See which U.S. housing statistics, Florida recorded sales, and verified NYC property and condo records are available, with sources and refresh details.",
  reviewedOn: "2026-11-30",
  intro: "Realtors Dashboard publishes housing market data for all 50 states and Washington, DC, recorded residential sales across Florida, and verified property and condo sale records in New York City.",
  download: {
    href: "https://huggingface.co/datasets/BigAppleDigital/nyc-condo-sale-benchmarks",
    label: "Download NYC condo sale benchmarks",
    description: "The January–September 2026 release includes 229 ZIP and quarter benchmarks from 9,321 recorded condo sales across all five boroughs. Download the CSV or Parquet file and review the source and filtering rules.",
  },
  sections: [
    {
      heading: "Geographic coverage",
      body: "The level of detail depends on the dataset and location.",
      bullets: [
        "U.S. housing markets cover states, counties, Census places, and ZIP Code Tabulation Areas where data is available. New Jersey and Connecticut are included in the market directory.",
        "Florida recorded sales cover qualifying residential transfers across all 67 counties. Sale dates are published by month.",
        "New York City coverage includes eligible recorded sales, verified condo-unit matches, and published comparable sales and ZIP benchmarks.",
      ],
    },
    {
      heading: "Data sources",
      body: "Market pages identify the sources and reporting periods for their published figures.",
      bullets: [
        "U.S. market statistics draw from the Census Bureau’s American Community Survey, the FHFA House Price Index, and Realtor.com Economic Research asking-price statistics where available.",
        "Florida recorded prices and sale months come from the Florida Department of Revenue parcel roll.",
        "NYC records draw from the Department of Finance rolling sales and ACRIS, plus Department of City Planning parcel data.",
      ],
    },
    {
      heading: "Refresh policy",
      body: "We trigger refreshes manually and validate each update before publishing it. The reporting period tells you what dates the figures cover. The publication date tells you when the snapshot went live.",
    },
    {
      heading: "How to compare prices",
      body: "An asking price measures what sellers list, a recorded sale shows the reported price of a transfer, and a price index tracks movement over time. Our asking prices come from published summaries of listings. Check the metric, geography, and reporting period before comparing two markets.",
    },
  ],
};

export const marketExplorerCopy = {
  title: "NYC Recorded Sales by ZIP | Realtors Dashboard",
  h1: "NYC Recorded Sales Market Explorer",
  description: "Find recorded sales, median prices, and transaction counts by NYC ZIP. Each published market report shows the reporting period and available sale records.",
  intro: "Search an NYC ZIP to find recorded sale prices, transaction counts, and the reporting period for that market. Open a published ZIP report to see individual sale prices and dates.",
  guidance: "Compare the reporting period and transaction count before comparing median prices. Each report states which geography and sales it covers.",
  reviewedOn: "2026-12-09",
  exampleZips: ["10021", "10467", "10301"],
} as const;

export const opportunityScreenerCopy = {
  title: "NYC Property Opportunity Screener | Realtors Dashboard",
  h1: "NYC Property Opportunity Screener",
  description: "Screen NYC condo sale records and building estimates. Use the Opportunity Score and available sales benchmarks to build a shortlist.",
  intro: "Review recorded NYC condo sales and separately labeled building estimates. Use the Opportunity Score and available benchmarks to decide which records to investigate.",
  reviewedOn: "2026-12-02",
} as const;

export const opportunityScoreMethodology = {
  title: "Opportunity Score Explained",
  metaTitle: "Opportunity Score Explained - How We Rate Properties | Realtors Dashboard",
  metaDescription: "See how NYC condo units earn up to 100 points from the recorded price gap, building price trend and age of the sale.",
  reviewedOn: "2026-11-29",
  intro: "The NYC condo unit Opportunity Score compares the unit’s last recorded sale with sales in its building. The 0–100 score combines the price gap, the building’s price trend and the age of the unit sale.",
  sections: [
    {
      heading: "How the three components add up",
      body: "The unit needs a recorded sale price and a building benchmark. We add the three components and round the total to the nearest whole point.",
      bullets: [
        "Price gap, up to 40 points. Each percentage point the unit sold below the building benchmark adds one point, up to 40. A sale at or above the benchmark earns zero price-gap points.",
        "Building trend, up to 30 points. We compare average sale prices in the two most recent years with qualifying building sales. Each percentage point of growth adds one point, up to 30. A flat or falling average earns zero. With only one qualifying year, the calculation assigns 20 points.",
        "Sale recency, up to 30 points. A sale less than 180 days old earns 30 points. Sales aged 180–364 days earn 25, those aged 365–729 days earn 20, and older sales earn 10.",
      ],
    },
    {
      heading: "Which sales form the building benchmark?",
      body: "We start with the building’s 100 most recent recorded sales, or all its sales if there are fewer. We keep prices from $50,000 through $10 million and take the middle price in sorted order. When two prices sit in the middle, we use the higher one. The unit’s own sale can be among them.",
    },
    {
      heading: "How to interpret a high score",
      body: "A recent sale can earn points even when its price equals the building benchmark. Check the number and dates of the building sales, then compare units of similar size, floor and condition. A sale price reflects the transfer on its recorded date. A current asking price or an appraisal answers a different question.",
    },
    {
      heading: "Where this calculation applies",
      body: "Use this calculation for NYC condo units in the Units (Verified Sales) tab of the Opportunity Screener. The Buildings (Estimated) tab displays separate property estimates. Trending Areas ranks whole ZIP codes using market-level sales activity.",
    },
  ],
};

export const verifiedSalesMethodology = {
  title: "Verified Sales vs Estimates",
  metaTitle: "Verified Sales vs Estimates - How We Show Both | Realtors Dashboard",
  metaDescription: "Learn how to read NYC and Florida recorded sale prices alongside property estimates, asking prices and market benchmarks.",
  reviewedOn: "2026-11-29",
  intro: "A recorded sale documents the price reported for a property transfer. An estimate is a model’s opinion of value. Check the field label, source and date before comparing two numbers.",
  sections: [
    {
      heading: "Where to find a recorded sale",
      body: "NYC property and condo records identify published transfers from city records. In Florida, qualifying residential transfers come from the Department of Revenue parcel roll, which supplies a sale year and month. Use the parcel or unit identifier to check that two records refer to the same property.",
    },
    {
      heading: "When a price represents an estimate",
      body: "An estimated value can help you investigate a property between sales. A county median asking price summarizes what sellers asked across listings during a reporting period. To establish what one buyer paid, use that property’s recorded transfer.",
    },
    {
      heading: "How to choose comparable sales",
      body: "Check the transfer date, the type of property and the unit or parcel that changed hands. A nominal transfer or a sale covering several units can give a misleading price for a single home. On a NYC condo unit, check the recorded unit sale and the building benchmark behind its Opportunity Score.",
    },
  ],
};
