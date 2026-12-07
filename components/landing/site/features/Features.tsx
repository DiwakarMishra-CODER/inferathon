import type { CSSProperties } from "react";
import { ASSETS } from "../assets";
import f from "../landing.module.css";
import { Art } from "../shared/Art";
import { Ticks } from "../shared/Brand";
import { ChatDots, Coins, Document, Mic, WhatsApp } from "../shared/icons";
import { Badge, Label, Underlined } from "../shared/Text";
import { BoloExample } from "./BoloExample";
import { LettersIcon, ScanPage } from "./icons";
import { LanguageTabs } from "./LanguageTabs";
import { ScanBill } from "./ScanBill";
import s from "./features.module.css";

/**
 * Section 4 (Mockup 4): what tmrw understands, around the shop counter. Four cards with small illustrative
 * interactions (a WhatsApp order that becomes structured, a voice question, a bill that is scanned, one message in
 * three languages). All examples are the sample shop: nothing is recorded, sent or read by a model here.
 */

const d = (ms: number) => ({ "--d": `${ms}ms` }) as CSSProperties;

export function Features() {
  return (
    <section id="features" aria-labelledby="features-title" data-observe="" className={s.section}>
      <div className={`${f.frame} ${s.stage}`}>
        <Art asset={ASSETS.leafLeft} alt="" className={s.leaf} />

        <header className={s.head}>
          <Badge className={s.badge} data-reveal="up">
            Built for real Indian businesses
          </Badge>
          <h2 id="features-title" className={s.title} data-reveal="up" style={d(80)}>
            Everything you do, tmrw{" "}
            <span className={s.titleEnd}>
              <Underlined tone="plain" delay="650ms">
                understands.
              </Underlined>
              <Ticks className={s.titleTicks} draw="reveal" style={d(900)} />
            </span>
          </h2>
          <p className={s.sub} data-reveal="up" style={d(160)}>
            Capture, understand and organise your business from WhatsApp, voice, bills and more.
          </p>
        </header>

        <div className={s.scene} data-reveal="fade" style={d(150)}>
          <Art asset={ASSETS.counter} alt="" originX={0} originY={0} className={s.counter} />
          <Ticks className={s.headTicks} draw="reveal" style={d(1100)} />
        </div>

        <ul className={s.cards}>
          {/* WhatsApp orders */}
          <li className={`${s.card} ${s.cWa}`} data-reveal="up" style={d(200)}>
            <span className={s.tile} aria-hidden="true">
              <WhatsApp className={s.tileIcon} />
            </span>
            <div className={s.text}>
              <h3 className={s.cardTitle}>WhatsApp Orders</h3>
              <p className={s.cardBody}>Turn casual chats into structured orders.</p>
              <ul className={s.chips} aria-label="Read from the message">
                <li className={s.chip} data-reveal="right" style={d(1250)}>
                  20 kg peda
                </li>
                <li className={s.chip} data-reveal="right" style={d(1380)}>
                  Pay by Mon
                </li>
                <li className={`${s.chip} ${s.chipKeep}`} data-reveal="right" style={d(1510)}>
                  Unpaid order after Keep
                </li>
              </ul>
            </div>
            <figure className={s.phone} aria-label="Example WhatsApp message">
              <div className={s.phoneBar} aria-hidden="true">
                <svg className={s.phoneBack} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M19 12H5M11 6l-6 6 6 6" />
                </svg>
                <WhatsApp className={s.phoneWa} />
                <svg className={s.phoneCall} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M6.6 3.5h2.6l1.4 4-2 1.5a12 12 0 0 0 6.4 6.4l1.5-2 4 1.4v2.6a2 2 0 0 1-2.2 2A17 17 0 0 1 4.6 5.7a2 2 0 0 1 2-2.2Z" />
                </svg>
              </div>
              <div className={s.phoneBody}>
                <p className={s.msg} lang="hi-Latn">
                  Bhaiya, 20 kg peda <br />
                  ready kar do. <br />
                  Payment Monday.
                  <span className={s.msgMeta}>
                    10:24 AM
                    <svg className={s.msgTicks} viewBox="0 0 20 12" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-label="Read" role="img">
                      <path d="m1 6.5 3.5 3.5L11 2.5M8.5 9.5l.6.5L16.5 2.5" />
                    </svg>
                  </span>
                </p>
              </div>
            </figure>
          </li>

          {/* Just Bolo */}
          <li className={`${s.card} ${s.cBolo}`} data-reveal="up" style={d(300)}>
            <span className={s.tile} aria-hidden="true">
              <Mic className={s.tileIcon} />
            </span>
            <div className={s.text}>
              <h3 className={s.cardTitle}>Just Bolo</h3>
              <p className={s.cardBody}>Use voice in Hindi or Hinglish, naturally.</p>
            </div>
            <BoloExample />
          </li>

          {/* Scan bills */}
          <li className={`${s.card} ${s.cScan}`} data-reveal="up" style={d(250)}>
            <span className={s.tile} aria-hidden="true">
              <ScanPage className={s.tileIcon} />
            </span>
            <div className={s.text}>
              <h3 className={s.cardTitle}>Scan Bills</h3>
              <p className={s.cardBody}>Extract key details from supplier bills and invoices.</p>
              <p className={s.found} data-reveal="up" style={d(1700)}>
                <span className={s.foundDot} aria-hidden="true" />
                Total found: ₹25,000
              </p>
            </div>
            <ScanBill />
          </li>

          {/* Multilingual */}
          <li className={`${s.card} ${s.cLang}`} data-reveal="up" style={d(350)}>
            <span className={s.tile} aria-hidden="true">
              <LettersIcon className={s.letters} />
            </span>
            <div className={s.text}>
              <h3 className={s.cardTitle}>
                Multilingual <br className={s.brk} />
                Understanding
              </h3>
              <p className={`${s.cardBody} ${s.langDesc}`}>Understands your business in Hindi, English and Hinglish.</p>
            </div>
            <LanguageTabs />
          </li>
        </ul>

        <Label className={s.illus}>Examples - sample shop, nothing is sent</Label>

        <ul className={s.strip} data-reveal="up" style={d(250)}>
          <li className={s.stripItem}>
            <Coins className={s.stripIcon} />
            <span>Part payments tracked</span>
          </li>
          <li className={s.stripItem}>
            <Document className={s.stripIcon} />
            <span>Money off checked on the next bill</span>
          </li>
          <li className={s.stripItem}>
            <ChatDots className={s.stripIcon} />
            <span>
              Share from WhatsApp <span className={s.stripNote}>Android</span>
            </span>
          </li>
        </ul>
      </div>
    </section>
  );
}
