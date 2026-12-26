import { useEffect } from 'react';

const STYLE_ELEMENT_ID = 'mahjong-pocket-card-print-styles';

const PRINT_CSS = `
@media print {
  @page {
    size: portrait;
    margin: 12mm;
  }

  html,
  body {
    background: #ffffff !important;
    margin: 0 !important;
    padding: 0 !important;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }

  body * {
    visibility: hidden !important;
  }

  [data-testid="pocket-card"],
  [data-testid="pocket-card"] * {
    visibility: visible !important;
  }

  [data-testid="pocket-card"] {
    position: fixed !important;
    left: 50% !important;
    top: 50% !important;
    transform: translate(-50%, -50%) !important;
    width: 105mm !important;
    min-height: 148mm !important;
    max-height: 148mm !important;
    margin: 0 !important;
    padding: 5mm 4mm !important;
    background: #ffffff !important;
    border: 0.75pt solid #8c8578 !important;
    border-radius: 3mm !important;
    box-shadow: none !important;
    box-sizing: border-box !important;
    display: flex !important;
    flex-direction: column !important;
    justify-content: space-between !important;
    page-break-inside: avoid !important;
    break-inside: avoid !important;
    overflow: hidden !important;
  }

  [data-testid="pocket-card"] [data-pocket-print-title="true"] {
    color: #141414 !important;
  }

  [data-testid="pocket-card"] [data-pocket-print-heading="true"] {
    color: #7a5618 !important;
  }

  [data-testid="pocket-card"] [data-pocket-print-caption="true"] {
    color: #1e1e1e !important;
  }

  [data-testid="pocket-card"] [data-pocket-print-hairline="true"] {
    background-color: rgba(20, 20, 20, 0.14) !important;
  }

  [data-testid="pocket-card"] [data-pocket-print-stack="true"] {
    flex-direction: column !important;
    align-items: center !important;
    justify-content: flex-start !important;
    width: 100% !important;
  }

  [data-testid="pocket-card"] [data-pocket-print-column="true"] {
    width: 100% !important;
    flex: none !important;
    align-items: center !important;
  }

  [data-testid="pocket-card"] [data-pocket-print-divider="true"] {
    width: 100% !important;
    height: 1px !important;
    margin-left: 0 !important;
    margin-right: 0 !important;
    margin-top: 4px !important;
    margin-bottom: 4px !important;
    align-self: stretch !important;
  }
}
`;

let activePrintMounts = 0;

/** Injects `@media print` rules on web while a pocket card is mounted so printing outputs a single portrait A6 card. */
export function usePocketPrintStyles(): void {
  useEffect(() => {
    if (typeof document === 'undefined') return;
    activePrintMounts += 1;
    if (!document.getElementById(STYLE_ELEMENT_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ELEMENT_ID;
      style.textContent = PRINT_CSS;
      document.head.appendChild(style);
    }
    return () => {
      activePrintMounts = Math.max(0, activePrintMounts - 1);
      if (activePrintMounts === 0) {
        document.getElementById(STYLE_ELEMENT_ID)?.remove();
      }
    };
  }, []);
}

/** Triggers the browser print dialog on web. */
export function triggerPocketPrint(): void {
  if (typeof window !== 'undefined' && typeof window.print === 'function') {
    window.print();
  }
}
