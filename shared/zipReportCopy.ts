interface ZipSample {
  transactionCount: number | null;
  medianPrice: number | null;
}

export function zipReportCopy(zip: string, sample?: ZipSample | null) {
  const count = sample?.transactionCount;
  const median = sample?.medianPrice;
  const sampleText = count && count > 0
    ? `The published sample covers ${count.toLocaleString("en-US")} recorded ${count === 1 ? "sale" : "sales"} in ZIP ${zip}` +
      (median && median > 0 ? `, with a median price of $${median.toLocaleString("en-US")}.` : ".")
    : `Explore recorded property sales in ZIP ${zip}.`;
  return {
    title: `ZIP ${zip} Real Estate Sales and Prices | Realtors Dashboard`,
    h1: `Recorded Sales and Prices in ZIP ${zip}`,
    description: `${sampleText} Review recent transfers by address, sale date and price.`,
  };
}
