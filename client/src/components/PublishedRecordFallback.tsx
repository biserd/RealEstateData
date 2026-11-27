import type { ReactNode } from "react";

// Capture the Worker document before React mounts. Keep its actual DOM nodes
// so a failed chunk or API request can never turn a published sale into a 404.
const record = typeof document === "undefined"
  ? null
  : document.querySelector<HTMLElement>("#root > main[data-record-path]");

function currentRecord() {
  if (!record) return null;
  const canonical = new URL(record.dataset.recordPath!, window.location.origin);
  const actual = new URL(window.location.href);
  if (canonical.pathname !== actual.pathname) return null;
  if (canonical.searchParams.has("geoType") && canonical.searchParams.get("geoType") !== (actual.searchParams.get("geoType") ?? "zip")) return null;
  return record;
}

export function publishedUnitTransfer() {
  const data = currentRecord()?.dataset;
  if (!data?.saleDate || !data.salePrice) return undefined;
  return { salePrice: Number(data.salePrice), saleDate: data.saleDate };
}

export function PublishedRecordFallback({ children }: { children: ReactNode }) {
  const current = currentRecord();
  if (!current) return <>{children}</>;
  return <div ref={host => { if (host) host.appendChild(current); }} />;
}
