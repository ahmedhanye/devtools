import Link from "next/link";

import {
  GETTING_STARTED_URL,
  INSTALL_COMMAND,
} from "../../lib/landing/content";
import { CopyButton } from "./copy-button";
import { HeroMoonCanvas } from "./hero-moon-canvas";

export function LandingHero() {
  return (
    <header
      className="fd-hero"
      id="fd-sec-hero"
      data-fd-status="devtools · Local developer tools for humans and coding agents"
    >
      <div>
        <h1 className="fd-h1">
          Serious dev tools,
          <br />
          <span className="or">for devs and agents.</span>
        </h1>
        <div className="fd-cta-row">
          <Link href={GETTING_STARTED_URL} className="fd-btn-yellow">
            Get started
          </Link>
          <div className="fd-curl-box">
            <code>$ {INSTALL_COMMAND}</code>
            <CopyButton text={INSTALL_COMMAND} />
          </div>
        </div>
        <p className="fd-subline">
          Runs locally on macOS &amp; Linux · Ready for every coding agent
        </p>
      </div>

      <div className="planet-wrap">
        <HeroMoonCanvas />
      </div>
    </header>
  );
}
