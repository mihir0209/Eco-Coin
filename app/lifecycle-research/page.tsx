import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { LifecycleResearchWorkbench } from "@/components/lifecycle-research-workbench";
import { canAccessLifecycleWorkbench } from "@/lib/lifecycle-access";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const metadata = {
  title: "Lifecycle research workbench | Eco-Coin",
  description: "Local research notebook for measured laboratory reference-capacity trends.",
};

const seriesPath = join(process.cwd(), "data", "research", "nasa-rw1-reference-capacity.jcs.json");
const benchmarkPath = join(process.cwd(), "data", "research", "nasa-rw1-capacity-benchmark.jcs.json");

export default async function LifecycleResearchPage() {
  const requestHeaders = await headers();
  if (!canAccessLifecycleWorkbench(process.env, requestHeaders.get("host"))) notFound();

  const [seriesBytes, benchmarkBytes] = await Promise.all([readFile(seriesPath), readFile(benchmarkPath)]);
  const actualHashes = {
    series: createHash("sha256").update(seriesBytes).digest("hex"),
    benchmark: createHash("sha256").update(benchmarkBytes).digest("hex"),
  };
  if (actualHashes.series !== "466ca3cead7a1d9e7036ceb8c72d95af2489bb4000a3580b418fde55e86ac262" ||
      actualHashes.benchmark !== "ee8420dadaa8b0193e7631cb430502bc58a5d31a2fff0feef9df82d9c477b8e5") {
    notFound();
  }
  const series = JSON.parse(seriesBytes.toString("utf8"));
  const benchmark = JSON.parse(benchmarkBytes.toString("utf8"));
  return <LifecycleResearchWorkbench
    series={series}
    benchmark={benchmark}
    fixtureHashes={actualHashes}
  />;
}
