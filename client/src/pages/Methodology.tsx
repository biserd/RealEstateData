import { useRoute, Link } from "wouter";
import { MarketingLayout } from "@/components/layouts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { SEO } from "@/components/SEO";
import { BreadcrumbsJsonLd } from "@/components/JsonLd";
import { homepageMarketCopy } from "@shared/homepageMarketCopy";
import { dataCoverage, nycRollingSalesUrl, opportunityScoreMethodology, verifiedSalesMethodology } from "@shared/publicCoverageCopy";
import {
  ArrowRight,
  CheckCircle2,
  Database,
  FileSearch,
  Gauge,
  ListChecks,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import NotFound from "@/pages/not-found";

type TopicKey =
  | "opportunity-score"
  | "data-coverage"
  | "verified-vs-estimates";

interface TopicContent {
  title: string;
  metaTitle: string;
  metaDescription: string;
  intro: string;
  reviewedOn: string;
  sections: { heading: string; body: string; bullets?: string[] }[];
  ctaLabel: string;
  ctaHref: string;
  related: { topic: TopicKey; title: string; description: string }[];
}

const TOPICS: Record<TopicKey, TopicContent> = {
  "opportunity-score": {
    ...opportunityScoreMethodology,
    ctaLabel: "See top-scored opportunities",
    ctaHref: "/investment-opportunities",
    related: [
      {
        topic: "verified-vs-estimates",
        title: "Verified Sales vs Estimates",
        description:
          "How to identify the recorded price used for a condo unit.",
      },
      {
        topic: "data-coverage",
        title: "Data Coverage",
        description:
          "Where the underlying data comes from and which markets we currently cover.",
      },
    ],
  },
  "data-coverage": {
    ...dataCoverage,
    ctaLabel: "Browse the developer API",
    ctaHref: "/developers",
    related: [
      {
        topic: "verified-vs-estimates",
        title: "Verified Sales vs Estimates",
        description:
          "How verified transactions are surfaced separately from automated estimates.",
      },
      {
        topic: "opportunity-score",
        title: "Opportunity Score Explained",
        description:
          "How the verified data is turned into the 0-100 Opportunity Score.",
      },
    ],
  },
  "verified-vs-estimates": {
    ...verifiedSalesMethodology,
    ctaLabel: "Explore recorded NYC unit sales",
    ctaHref: "/investment-opportunities",
    related: [
      {
        topic: "opportunity-score",
        title: "Opportunity Score Explained",
        description: "How a recorded unit sale compares with its building benchmark.",
      },
      {
        topic: "data-coverage",
        title: "Data Coverage",
        description:
          "Where verified sales come from and how often they refresh.",
      },
    ],
  },
};

const TOPIC_ICONS: Record<TopicKey, React.ComponentType<{ className?: string }>> =
  {
    "opportunity-score": Gauge,
    "data-coverage": Database,
    "verified-vs-estimates": ShieldCheck,
  };

export default function Methodology() {
  const [, params] = useRoute<{ topic: string }>("/methodology/:topic");
  const topic = (params?.topic || "") as TopicKey;
  const content = TOPICS[topic];

  if (!content) return <NotFound />;

  const Icon = TOPIC_ICONS[topic];
  const canonical = `https://realtorsdashboard.com/methodology/${topic}`;

  return (
    <MarketingLayout showBackButton={false}>
      <SEO
        title={content.metaTitle}
        description={content.metaDescription}
        canonicalUrl={canonical}
        ogType="article"
      />
      <BreadcrumbsJsonLd
        items={[
          { name: "Home", url: "/" },
          { name: "Methodology", url: "/methodology/opportunity-score" },
          { name: content.title, url: `/methodology/${topic}` },
        ]}
      />

      <div className="mx-auto max-w-4xl px-4 py-12 md:px-6">
        <div className="mb-10">
          <div
            className="flex items-center gap-3 mb-4"
            data-testid={`methodology-${topic}-header`}
          >
            <div className="flex h-10 w-10 items-center justify-center rounded-md bg-primary/10 text-primary">
              <Icon className="h-5 w-5" />
            </div>
            <Badge variant="secondary">Methodology</Badge>
          </div>
          <h1
            className="text-3xl font-bold tracking-tight md:text-4xl mb-4"
            data-testid={`text-methodology-title-${topic}`}
          >
            {content.title}
          </h1>
          <p className="text-lg text-muted-foreground">{content.intro}</p>
          {topic === "opportunity-score" && (
            <p className="mt-2 text-sm">
              <Link className="underline" href="/guides/what-is-an-opportunity-score">See a worked example for a Manhattan condo</Link>
            </p>
          )}
          <p className="mt-4 text-sm text-muted-foreground">
            By the Realtors Dashboard Data Editorial Team · Last reviewed {content.reviewedOn}
          </p>
        </div>

        <Card className="mt-8">
          <CardHeader><CardTitle>Official sources and corrections</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm text-muted-foreground">
            {topic === "data-coverage" ? (
              <>
                <ul className="space-y-2">
                  {homepageMarketCopy.markets.map(({ href, label }) => (
                    <li key={href}><a className="underline" href={href}>{label}</a></li>
                  ))}
                </ul>
                <p><a className="underline" href={dataCoverage.download.href}>{dataCoverage.download.label}</a>. {dataCoverage.download.description}</p>
              </>
            ) : (
              <p>See the <Link className="underline" href="/methodology/data-coverage">data coverage and sources</Link> for each market’s reporting period and publication policy.</p>
            )}
            <p><a className="underline" href={nycRollingSalesUrl} target="_blank" rel="noreferrer">NYC rolling sales</a>{" · "}<a className="underline" href="https://a836-acris.nyc.gov/CP/" target="_blank" rel="noreferrer">ACRIS</a>{" · "}<a className="underline" href="https://www.nyc.gov/site/planning/data-maps/open-data/dwn-pluto-mappluto.page" target="_blank" rel="noreferrer">PLUTO</a></p>
            <p>Scores and estimates are research inputs, not appraisals or investment advice. <a className="underline" href="mailto:hello@realtorsdashboard.com?subject=Methodology%20correction">Report a correction</a>.</p>
          </CardContent>
        </Card>

        <div className="space-y-6">
          {content.sections.map((section, idx) => (
            <Card key={idx}>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <ListChecks className="h-5 w-5 text-muted-foreground" />
                  {section.heading}
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <p className="text-muted-foreground">{section.body}</p>
                {section.bullets && section.bullets.length > 0 && (
                  <ul className="space-y-2">
                    {section.bullets.map((item, i) => (
                      <li
                        key={i}
                        className="flex gap-3"
                        data-testid={`bullet-${topic}-${idx}-${i}`}
                      >
                        <CheckCircle2 className="h-5 w-5 flex-shrink-0 text-primary mt-0.5" />
                        <span className="text-muted-foreground">{item}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          ))}
        </div>

        <Card className="mt-10">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 pt-6">
            <div>
              <p className="font-semibold">Ready to put this into practice?</p>
              <p className="text-sm text-muted-foreground">
                Try it on real properties and see the methodology in action.
              </p>
            </div>
            <Link href={content.ctaHref}>
              <Button data-testid={`button-methodology-cta-${topic}`}>
                {content.ctaLabel}
                <ArrowRight className="ml-2 h-4 w-4" />
              </Button>
            </Link>
          </CardContent>
        </Card>

        <div className="mt-12">
          <h2 className="text-xl font-semibold mb-4 flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-muted-foreground" />
            Related methodology
          </h2>
          <div className="grid gap-4 md:grid-cols-2">
            {content.related.map((rel) => {
              const RelIcon = TOPIC_ICONS[rel.topic];
              return (
                <Link key={rel.topic} href={`/methodology/${rel.topic}`}>
                  <Card
                    className="hover-elevate cursor-pointer"
                    data-testid={`card-related-${rel.topic}`}
                  >
                    <CardContent className="pt-6">
                      <div className="flex items-start gap-3">
                        <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                          <RelIcon className="h-4 w-4" />
                        </div>
                        <div>
                          <p className="font-semibold mb-1">{rel.title}</p>
                          <p className="text-sm text-muted-foreground">
                            {rel.description}
                          </p>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                </Link>
              );
            })}
          </div>
        </div>

        <Card className="mt-8">
          <CardContent className="flex flex-wrap items-center justify-between gap-4 pt-6">
            <div className="flex items-center gap-3">
              <FileSearch className="h-5 w-5 text-muted-foreground" />
              <p className="text-sm text-muted-foreground">
                Want to compare us with other real estate tools?
              </p>
            </div>
            <Link href="/comparisons">
              <Button
                variant="outline"
                data-testid="button-comparisons-from-methodology"
              >
                See comparisons
              </Button>
            </Link>
          </CardContent>
        </Card>
      </div>
    </MarketingLayout>
  );
}
