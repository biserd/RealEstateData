import type { HomepageStats } from "./homepageStats";

// Verified against production D1 for the manual publication covering October 2026 sales.
// Refresh this snapshot with each manually published dataset. The version check
// in storage prevents presenting these counts as current after publication.
export const publishedHomepageSnapshot: HomepageStats & { datasetVersionId: string } = {
  datasetVersionId: "32354590-f697-4aff-bf91-0dc05009a548",
  publishedAt: "2026-12-01T01:15:28.059Z",
  saleBackedUnits: 13_409,
  publicProperties: 3_768,
  recordedSaleRows: 66_430,
  publishedMarketSnapshots: 109,
  approvedDataFeeds: 2,
  snapshotStatus: "current",
};
