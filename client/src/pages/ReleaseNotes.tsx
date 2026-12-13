import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { MarketingHeader } from "@/components/MarketingHeader";
import { Footer } from "@/components/Footer";
import { SEO } from "@/components/SEO";
import { releaseNotes, releaseNotesPage } from "@shared/releaseNotes";
import { 
  Sparkles, 
  Zap, 
  Bug, 
  Shield,
  Code,
  TrendingUp,
  Building2,
  CreditCard,
  Key
} from "lucide-react";

const changeTypeConfig = {
  feature: { icon: Sparkles, label: "New Feature", className: "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400" },
  improvement: { icon: Zap, label: "Improvement", className: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400" },
  fix: { icon: Bug, label: "Bug Fix", className: "bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400" },
  security: { icon: Shield, label: "Security", className: "bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400" },
};

const versionTypeConfig = {
  major: "destructive",
  minor: "default",
  patch: "secondary",
} as const;

export default function ReleaseNotes() {
  return (
    <>
      <SEO 
        title={releaseNotesPage.title}
        description={releaseNotesPage.description}
      />
      <div className="min-h-screen bg-background">
      <MarketingHeader />

      <main className="py-12 md:py-16">
        <div className="mx-auto max-w-4xl px-4 md:px-6">
          <div className="mb-12 text-center">
            <Badge variant="outline" className="mb-4">Changelog</Badge>
            <h1 className="text-4xl font-bold tracking-tight mb-4" data-testid="text-release-notes-title">
              {releaseNotesPage.heading}
            </h1>
            <p className="text-lg text-muted-foreground max-w-2xl mx-auto">
              {releaseNotesPage.intro}
            </p>
          </div>

          <div className="space-y-8">
            {releaseNotes.map((release, index) => (
              <Card key={release.version} className={index === 0 ? "border-primary/50" : ""}>
                <CardHeader>
                  <div className="flex flex-wrap items-center gap-3">
                    <Badge variant={versionTypeConfig[release.type]}>
                      v{release.version}
                    </Badge>
                    <span className="text-sm text-muted-foreground">{release.date}</span>
                    {index === 0 && <Badge variant="outline">Latest</Badge>}
                  </div>
                  <CardTitle className="text-xl">{release.title}</CardTitle>
                  <CardDescription>{release.description}</CardDescription>
                </CardHeader>
                <CardContent>
                  <ul className="space-y-4">
                    {release.changes.map((change, changeIndex) => {
                      const config = changeTypeConfig[change.type];
                      const Icon = config.icon;
                      return (
                        <li key={changeIndex} className="flex gap-3">
                          <div className={`flex h-6 w-6 flex-shrink-0 items-center justify-center rounded ${config.className}`}>
                            <Icon className="h-3.5 w-3.5" />
                          </div>
                          <div className="flex-1">
                            <p className="font-medium">{change.title}</p>
                            {change.description && (
                              <p className="text-sm text-muted-foreground mt-0.5">
                                {change.description}
                              </p>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                </CardContent>
              </Card>
            ))}
          </div>

          <Separator className="my-12" />

          <div className="text-center">
            <p className="text-muted-foreground">
              Have a feature request or found a bug?{" "}
              <a href="/contact" className="text-primary hover:underline">
                Let us know
              </a>
            </p>
          </div>
        </div>
      </main>

      <Footer />
      </div>
    </>
  );
}
