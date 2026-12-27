export interface TicketSettings {
  brandName?: string | null;
  logoUrl?: string | null;
  primaryColor?: string | null;
  ticketPaperWidth?: number | null;
}

export interface TicketLine {
  name: string;
  quantity: number | string;
  unitPrice?: string;
  discountAmount?: string;
  lineTotal: string;
  notes?: string | null;
}

export interface TicketPayment {
  label: string;
  amount: string;
  reference?: string | null;
}

export interface TicketData {
  kindLabel: string;
  reference: string;
  dateText: string;
  items: TicketLine[];
  total: string;
  payments: TicketPayment[];
  customerName?: string | null;
  debtText?: string | null;
  cashReceived?: string | null;
  changeAmount?: string | null;
  status?: 'PAGADA' | 'ANULADA';
  footer?: string;
}

export function escapeTicketHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatTicketQty(value: number | string): string {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return String(value);
  return Number.isInteger(num) ? String(num) : num.toFixed(3).replace(/0+$/, '').replace(/\.$/, '');
}

export function buildInternalTicketHtml(
  ticket: TicketData,
  settings: TicketSettings,
  widthOverride?: number,
): string {
  const width = widthOverride === 58 || widthOverride === 80
    ? widthOverride
    : settings.ticketPaperWidth === 58
      ? 58
      : 80;
  const color =
    settings.primaryColor && /^#[0-9a-fA-F]{6}$/.test(settings.primaryColor)
      ? settings.primaryColor
      : '#f59e0b';
  const brandName = settings.brandName?.trim() || 'Mi local';
  const logo = settings.logoUrl
    ? `<img class="logo" src="${escapeTicketHtml(new URL(settings.logoUrl, window.location.origin).href)}" alt="">`
    : '';
  const narrow = width === 58;
  const rows = ticket.items
    .map((item) => {
      const discount = item.discountAmount && Number(item.discountAmount) > 0
        ? ` · desc. S/ ${escapeTicketHtml(item.discountAmount)}`
        : '';
      const sub = [
        item.unitPrice ? `S/ ${escapeTicketHtml(item.unitPrice)} c/u` : '',
        discount,
        item.notes ? `· ${escapeTicketHtml(item.notes)}` : '',
      ]
        .filter(Boolean)
        .join(' ');
      return `<tr>
        <td class="qty">${escapeTicketHtml(formatTicketQty(item.quantity))}×</td>
        <td>
          <div class="name">${escapeTicketHtml(item.name)}</div>
          ${sub ? `<div class="sub">${sub}</div>` : ''}
        </td>
        <td class="amount">S/ ${escapeTicketHtml(item.lineTotal)}</td>
      </tr>`;
    })
    .join('');
  const payments = ticket.payments
    .map(
      (payment) =>
        `<div class="row"><span>${escapeTicketHtml(payment.label)}${payment.reference ? ` · ${escapeTicketHtml(payment.reference)}` : ''}</span><span>S/ ${escapeTicketHtml(payment.amount)}</span></div>`,
    )
    .join('');
  const customer = ticket.customerName
    ? `<div class="row"><span>Cliente</span><span>${escapeTicketHtml(ticket.customerName)}</span></div>`
    : '';
  const debt = ticket.debtText
    ? `<div class="row debt"><span>${escapeTicketHtml(ticket.debtText)}</span></div>`
    : '';
  const cash = ticket.cashReceived
    ? `<div class="row"><span>Efectivo recibido</span><span>S/ ${escapeTicketHtml(ticket.cashReceived)}</span></div>
       <div class="row"><span>Vuelto</span><span>S/ ${escapeTicketHtml(ticket.changeAmount ?? '0.00')}</span></div>`
    : '';
  const annulled =
    ticket.status === 'ANULADA' ? '<div class="annulled">ANULADA</div>' : '';
  const footer = escapeTicketHtml(ticket.footer ?? 'Gracias por su compra');
  const padding = narrow ? '3mm 3mm 4mm' : '5mm 5mm 6mm';
  const bodyFont = narrow ? '8px' : '10px';
  const titleFont = narrow ? '11px' : '12px';
  const amountWidth = narrow ? '15mm' : '20mm';
  const qtyWidth = narrow ? '9mm' : '12mm';
  const logoSize = narrow ? '10mm' : '13mm';

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>Ticket interno ${escapeTicketHtml(ticket.reference)}</title>
<style>
  @page { size: ${width}mm auto; margin: 0; }
  * { box-sizing: border-box; }
  body { margin: 0; background: #fff; font-family: "Segoe UI", system-ui, sans-serif; color: #1c1917; }
  .ticket { width: ${width}mm; min-height: 60mm; margin: 0 auto; background: #fff; padding: ${padding}; position: relative; }
  .band { height: 2.5mm; background: ${color}; border-radius: 2px; margin-bottom: 3mm; }
  header { text-align: center; border-bottom: 1px dashed #a8a29e; padding-bottom: 2.5mm; }
  .logo { width: ${logoSize}; height: ${logoSize}; object-fit: cover; border-radius: 2mm; margin: 0 auto 1.5mm; display: block; }
  .brand { margin: 0; font-size: ${titleFont}; font-weight: 800; letter-spacing: .12em; text-transform: uppercase; }
  .doc { margin: 1.5mm 0 0; font-size: ${bodyFont}; color: #57534e; }
  .meta { margin: 2.5mm 0; font-size: ${bodyFont}; color: #57534e; display: flex; justify-content: space-between; gap: 3mm; }
  table { width: 100%; border-collapse: collapse; }
  td { vertical-align: top; padding: 1.2mm 0; border-bottom: 1px dotted #d6d3d1; font-size: ${bodyFont}; }
  td.qty { width: ${qtyWidth}; font-weight: 700; }
  td.amount { width: ${amountWidth}; text-align: right; font-weight: 600; white-space: nowrap; }
  .name { font-weight: 600; }
  .sub { font-size: ${narrow ? '7px' : '8px'}; color: #78716c; margin-top: .4mm; }
  .totals { margin-top: 2.5mm; border-top: 1.5px solid #1c1917; padding-top: 2mm; }
  .row { display: flex; justify-content: space-between; gap: 3mm; font-size: ${bodyFont}; margin-top: 1mm; }
  .row.total { font-size: ${narrow ? '13px' : '15px'}; font-weight: 800; margin-top: 2mm; }
  .row.debt { font-weight: 700; }
  .foot { margin-top: 3.5mm; text-align: center; font-size: ${narrow ? '7px' : '8px'}; color: #78716c; }
  .annulled { position: absolute; top: 26mm; left: 50%; transform: translateX(-50%) rotate(-14deg); border: 2px solid #dc2626; color: #dc2626; padding: 1.2mm 3mm; font-weight: 800; font-size: 14px; letter-spacing: .08em; opacity: .8; }
  @media print { body { background: #fff; } .ticket { margin: 0; } }
</style>
</head>
<body>
  <div class="ticket">
    ${annulled}
    <div class="band"></div>
    <header>
      ${logo}
      <p class="brand">${escapeTicketHtml(brandName)}</p>
      <p class="doc">Ticket interno · ${escapeTicketHtml(ticket.kindLabel)} ${escapeTicketHtml(ticket.reference)}</p>
    </header>
    <div class="meta"><span>${escapeTicketHtml(ticket.dateText)}</span><span>${escapeTicketHtml(ticket.kindLabel)}</span></div>
    <table><tbody>${rows}</tbody></table>
    <div class="totals">
      <div class="row total"><span>Total</span><span>S/ ${escapeTicketHtml(ticket.total)}</span></div>
      ${payments}
      ${cash}
      ${customer}
      ${debt}
    </div>
    <p class="foot">${footer}</p>
  </div>
</body>
</html>`;
}

/** Imprime HTML en un iframe oculto (el navegador muestra su dialogo de impresion). */
export function printHtmlDocument(html: string): void {
  const iframe = document.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';
  document.body.appendChild(iframe);
  const doc = iframe.contentDocument;
  if (!doc) {
    iframe.remove();
    return;
  }
  const cleanup = (): void => {
    window.setTimeout(() => iframe.remove(), 800);
  };
  iframe.onload = () => {
    window.setTimeout(() => {
      const win = iframe.contentWindow;
      if (!win) {
        iframe.remove();
        return;
      }
      win.focus();
      win.print();
      cleanup();
    }, 120);
  };
  doc.open();
  doc.write(html);
  doc.close();
}

export function printInternalTicket(ticket: TicketData, settings: TicketSettings): void {
  printHtmlDocument(buildInternalTicketHtml(ticket, settings));
}
