export function publishedSaleDescription(kind: "unit" | "property", label: string): string {
  const recordType = kind === "unit" ? "condo" : "property";
  const address = label.trim().replace(/\s+/g, " ");
  const opening = `Recorded ${recordType} sales for ${address}.`;
  const context = " See sale history and available comparable sales.";

  if (opening.length + context.length <= 158) return opening + context;
  if (opening.length <= 158) return opening;

  return `Explore the published ${recordType} sale history and available comparable sales for this address.`;
}

type SaleLocation = {
  address?: string | null;
  unit?: string | null;
  city?: string | null;
  state?: string | null;
  zipCode?: string | null;
};

function streetCase(value: string) {
  // Keep apartment identifiers such as PHB and 2S intact.
  const [street, ...suffix] = value.trim().replace(/\s+/g, " ").split(/,\s*/);
  const formatted = street.toLowerCase().replace(/(^|\s)[a-z]/g, part => part.toUpperCase());
  return [formatted, ...suffix.map(part => part.replace(/^unit\s*/i, "Unit "))].join(", ").trim();
}

export function salePageCopy(kind: "property" | "unit", record: SaleLocation) {
  const unit = record.unit?.trim();
  const street = streetCase(record.address || "") || (kind === "unit" ? "Building" : "Property");
  const prefix = kind === "unit" ? "Unit" : "Apt";
  const apartment = !unit || /^(?:#|(?:apt|unit|suite|ste|floor|fl)\b)/i.test(unit)
    ? unit : `${prefix} ${unit}`;
  const h1 = [street, apartment].filter(Boolean).join(", ");
  const city = streetCase(record.city || "");
  const zip = record.zipCode?.trim();
  const stateZip = [record.state, zip].filter(Boolean).join(" ");
  const locality = [city, stateZip].filter(Boolean).join(kind === "unit" ? " " : ", ");
  return {
    h1,
    title: `${h1}${zip ? ` · ${zip}` : ""} | Realtors Dashboard`,
    description: publishedSaleDescription(kind, [h1, locality].filter(Boolean).join(", ")),
  };
}

// A populated unit display address already includes its designation.
export function unitSalePageCopy(unit: {
  unitDisplayAddress?: string | null;
  buildingDisplayAddress?: string | null;
  unitDesignation?: string | null;
  borough?: string | null;
  zipCode?: string | null;
}) {
  const display = unit.unitDisplayAddress?.trim();
  return salePageCopy("unit", {
    address: display || unit.buildingDisplayAddress,
    unit: display ? undefined : unit.unitDesignation,
    city: unit.borough,
    zipCode: unit.zipCode,
  });
}
