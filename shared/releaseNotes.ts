export const releaseNotesPage = {
  title: "Release Notes | Realtors Dashboard",
  description: "Browse the Realtors Dashboard release history for developer API access, subscriptions, market analytics, and property research tools.",
  heading: "Release Notes",
  intro: "Browse the release history for the developer API, subscriptions, market reports, and property research tools.",
  updatedOn: "2026-12-13",
};

interface ReleaseNote {
  version: string;
  date: string;
  title: string;
  description: string;
  type: "major" | "minor" | "patch";
  changes: {
    type: "feature" | "improvement" | "fix" | "security";
    title: string;
    description?: string;
  }[];
}

export const releaseNotes: ReleaseNote[] = [
  {
    version: "1.3.0",
    date: "December 2025",
    title: "Developer API & Settings",
    description: "Introducing API access for Pro subscribers and new account settings.",
    type: "major",
    changes: [
      {
        type: "feature",
        title: "Developer API Access",
        description: "Pro subscribers can now generate API keys to programmatically access property data, market statistics, and opportunity scores.",
      },
      {
        type: "feature",
        title: "API Documentation",
        description: "Comprehensive developer documentation with code examples in cURL, JavaScript, and Python.",
      },
      {
        type: "feature",
        title: "Settings Page",
        description: "New account settings page with API key management for Pro users.",
      },
      {
        type: "feature",
        title: "Rate Limiting",
        description: "Secure rate limiting with 10 req/sec burst and 10,000 daily quota for API access.",
      },
      {
        type: "improvement",
        title: "Navigation Updates",
        description: "Added API and Developer links to header and footer for easier access.",
      },
    ],
  },
  {
    version: "1.2.0",
    date: "November 2025",
    title: "Stripe Subscriptions & Pro Features",
    description: "Monetization with Stripe and premium feature gating.",
    type: "major",
    changes: [
      {
        type: "feature",
        title: "Pro Subscription",
        description: "Introduced a Pro subscription with monthly and annual billing.",
      },
      {
        type: "feature",
        title: "Stripe Integration",
        description: "Secure payment processing with Stripe Checkout and customer portal.",
      },
      {
        type: "feature",
        title: "Feature Gating",
        description: "Pro-only features include AI assistant, Deal Memo generator, exports, and unlimited watchlists.",
      },
      {
        type: "improvement",
        title: "Pricing Page",
        description: "Clear comparison of Free vs Pro tiers with transparent pricing.",
      },
    ],
  },
  {
    version: "1.1.0",
    date: "October 2025",
    title: "Up and Coming ZIPs & Enhanced Analytics",
    description: "New trending neighborhoods feature and improved market analytics.",
    type: "minor",
    changes: [
      {
        type: "feature",
        title: "Up and Coming ZIPs",
        description: "Identify trending neighborhoods with our proprietary trend score algorithm.",
      },
      {
        type: "feature",
        title: "Enhanced Opportunity Scoring",
        description: "Improved 0-100 scoring with transparent breakdown of mispricing, confidence, and risk.",
      },
      {
        type: "improvement",
        title: "Market Explorer Filters",
        description: "Added more filtering options including property type, beds, baths, and year built.",
      },
      {
        type: "fix",
        title: "Price Formatting",
        description: "Fixed price display formatting for properties over $10M.",
      },
    ],
  },
  {
    version: "1.0.0",
    date: "September 2025",
    title: "Initial Launch",
    description: "Realtors Dashboard launches with core market intelligence features.",
    type: "major",
    changes: [
      {
        type: "feature",
        title: "Market Explorer",
        description: "View pricing bands (P25/P50/P75) for any ZIP, city, or neighborhood.",
      },
      {
        type: "feature",
        title: "Opportunity Screener",
        description: "Find underpriced properties with opportunity scoring.",
      },
      {
        type: "feature",
        title: "Property Details",
        description: "Comprehensive property information with comparable sales and market context.",
      },
      {
        type: "feature",
        title: "Watchlists",
        description: "Save and monitor properties of interest.",
      },
      {
        type: "feature",
        title: "AI Assistant",
        description: "Grounded AI insights backed by real data with citations.",
      },
      {
        type: "security",
        title: "Secure Authentication",
        description: "Username/password authentication with bcrypt password hashing.",
      },
    ],
  },
];
