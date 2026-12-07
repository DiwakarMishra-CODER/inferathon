import { LINKS } from "../content";
import { SuperlinkedLogo, TmrwLogo } from "../shared/Brand";
import { Document, GitHub } from "../shared/icons";
import s from "../landing.module.css";
import c from "./closing.module.css";

/**
 * The landing footer (bottom of Mockup 7), on the same dark green as the closing section: the wordmark, the repo and
 * its documentation, and Superlinked. No invented company details: one plain line says the shop is a sample and every
 * payment in the demo is simulated.
 */
export function LandingFooter() {
  return (
    <footer className={c.footer}>
      <div className={`${s.frame} ${c.footFrame}`}>
        <div className={c.footRow}>
          <TmrwLogo accent="ticks" className={c.footLogo} />
          <ul className={c.footLinks}>
            <li>
              <a className={c.footLink} href={LINKS.repo} target="_blank" rel="noopener noreferrer">
                <GitHub className={c.footIcon} />
                GitHub
                <span className={s.srOnly}> (opens in a new tab)</span>
              </a>
            </li>
            <li>
              <a className={c.footLink} href={LINKS.tryNumbers}>
                Try your own numbers
              </a>
            </li>
            <li>
              <a className={c.footLink} href={LINKS.docs} target="_blank" rel="noopener noreferrer">
                <Document className={c.footIcon} />
                Documentation
                <span className={s.srOnly}> (opens in a new tab)</span>
              </a>
            </li>
          </ul>
          <p className={c.footPowered}>
            <span>Powered by</span>
            <a
              className={c.footSl}
              href={LINKS.superlinked}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Superlinked (opens in a new tab)"
            >
              <SuperlinkedLogo className={c.footSlLogo} />
            </a>
          </p>
        </div>
        <p className={c.footNote}>Chashni Sweets is a sample shop. Every payment in the demo is simulated. MIT licence.</p>
      </div>
    </footer>
  );
}
