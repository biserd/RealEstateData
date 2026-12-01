export function publishedSaleDescription(kind: "unit" | "property", label: string): string {
  const recordType = kind === "unit" ? "condo" : "property";
  const address = label.trim().replace(/\s+/g, " ");
  const opening = `Recorded ${recordType} sales for ${address}.`;
  const context = " See sale history and available comparable sales.";

  if (opening.length + context.length <= 158) return opening + context;
  if (opening.length <= 158) return opening;

  return `Explore the published ${recordType} sale history and available comparable sales for this address.`;
}
