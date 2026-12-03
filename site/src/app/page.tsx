import "./landing.css";
import { AgentLoopSection } from "../components/landing/agent-loop-section";
import { CliAuditSection } from "../components/landing/cli-audit-section";
import { LandingHeader } from "../components/landing/header";
import { LandingHero } from "../components/landing/hero";
import { RoomFinaleSection } from "../components/landing/room-finale";
import { LandingStatusBar } from "../components/landing/status-bar";
import { WebUiSection } from "../components/landing/web-ui-section";

export default function HomePage() {
  return (
    <div className="fd-landing">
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
