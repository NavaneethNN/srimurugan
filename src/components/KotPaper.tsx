"use client";

import { createPortal } from "react-dom";
import { kotLines, PAPER_COLUMNS, type KotLine, type PaperWidth } from "@/lib/escpos";
import type { BrowserPrintJob } from "@/components/useKotPrinter";

const MONOSPACE = "'Courier New', Courier, 'Lucida Console', monospace";

/**
 * A ticket as it comes out of the printer. It is sized in character widths (ch), so lines break
 * exactly where the receipt printer breaks them; large lines are double width, as on the printer.
 */
export function KotPaper({ lines, paper, className = "" }: { lines: KotLine[]; paper: PaperWidth; className?: string }) {
  return (
    <div className={`text-black ${className}`} style={{ fontFamily: MONOSPACE, width: `${PAPER_COLUMNS[paper]}ch`, lineHeight: 1.3 }}>
      {lines.map((line, index) => (
        <div
          key={index}
          style={{
            textAlign: line.center ? "center" : "left",
            fontWeight: line.bold ? 700 : 400,
            fontSize: line.large ? "2em" : undefined,
            lineHeight: line.large ? 1.15 : undefined,
            whiteSpace: "pre-wrap",
            overflowWrap: "anywhere",
          }}
        >
          {line.text || " "}
        </div>
      ))}
    </div>
  );
}

function printCss(paper: PaperWidth, page: "roll" | "a4") {
  const printable = paper === "58mm" ? 48 : 72; // mm a thermal head prints across
  return `
    #kot-print-root { display: none; }
    @media print {
      @page { ${page === "a4" ? "size: A4 portrait; margin: 10mm;" : "margin: 0;"} }
      html, body { margin: 0 !important; padding: 0 !important; height: auto !important; min-height: 0 !important; background: #fff !important; }
      body > :not(#kot-print-root) { display: none !important; }
      #kot-print-root {
        display: block !important;
        width: ${paper};
        box-sizing: border-box;
        padding: 2mm ${(Number.parseInt(paper, 10) - printable) / 2}mm 4mm;
        ${page === "a4" ? "margin: 0 auto; border: 1px dashed #555;" : ""}
        font-size: ${(printable / PAPER_COLUMNS[paper] / 0.6).toFixed(3)}mm;
        color: #000;
        -webkit-print-color-adjust: exact;
        print-color-adjust: exact;
      }
    }`;
}

/**
 * Print-only copy of the ticket for browser printing. It is attached straight to <body> so that,
 * when printing, everything else can be hidden with display:none and the page is no longer than
 * the ticket (hiding with visibility would print the whole POS board's height of blank paper).
 */
export function KotPrintArea({ job }: { job: BrowserPrintJob | null }) {
  if (!job || typeof document === "undefined") return null;
  return createPortal(
    <div id="kot-print-root">
      {/* Static CSS built from two fixed options: nothing user-supplied reaches it. */}
      <style dangerouslySetInnerHTML={{ __html: printCss(job.paper, job.page) }} />
      <KotPaper lines={kotLines(job.ticket, job.paper, { ascii: false })} paper={job.paper} />
    </div>,
    document.body,
  );
}
