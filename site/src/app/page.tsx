import type { Metadata } from "next";

import "./landing.css";
import { JsonLd } from "@/components/json-ld";
import { buildLandingJsonLd, buildSharedSocialImages } from "@/lib/seo";
import {
  SITE_DESCRIPTION,
  SITE_LANDING_TITLE,
  SITE_TITLE,
  buildSiteUrl,
} from "@/lib/site-config";

import { AgentLoopSection } from "../components/landing/agent-loop-section";
import { CliAuditSection } from "../components/landing/cli-audit-section";
import { LandingHeader } from "../components/landing/header";
import { LandingHero } from "../components/landing/hero";
import { RoomFinaleSection } from "../components/landing/room-finale";
import { LandingStatusBar } from "../components/landing/status-bar";
import { WebUiSection } from "../components/landing/web-ui-section";

const sharedImages = [...buildSharedSocialImages()];
const landingUrl = buildSiteUrl("/");

export const metadata: Metadata = {
  title: {
    absolute: SITE_LANDING_TITLE,
  },
  description: SITE_DESCRIPTION,
  alternates: {
    canonical: landingUrl,
  },
  openGraph: {
    type: "website",
    siteName: SITE_TITLE,
    title: SITE_LANDING_TITLE,
    description: SITE_DESCRIPTION,
    url: landingUrl,
    images: sharedImages,
  },
  twitter: {
    card: "summary_large_image",
    title: SITE_LANDING_TITLE,
    description: SITE_DESCRIPTION,
    images: sharedImages,
  },
};

export default function HomePage() {
  return (
    <div className="fd-landing">
      <JsonLd data={buildLandingJsonLd()} />
      <LandingHeader />
      <div className="fd-rails">
        <LandingHero />
        <div className="fd-ruler" />
        <main>
          <CliAuditSection />
          <AgentLoopSection />
          <WebUiSection />
          <RoomFinaleSection />
        </main>
      </div>
      <LandingStatusBar />
    </div>
  );
}
