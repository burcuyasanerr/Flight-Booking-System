import { useEffect, useRef, useState } from 'react';

function calculateReceipt(items, shipping = 0, tax = 0) {
  const valid = (value) => Number.isSafeInteger(value) && value >= 0;
  if (
    !items.length ||
    !valid(shipping) ||
    !valid(tax) ||
    items.some((item) => !valid(item.price) || !Number.isSafeInteger(item.quantity) || item.quantity < 1)
  ) {
    throw new Error('Geçerli en az bir kalem ve pozitif tutar girilmelidir.');
  }
  const subtotal = items.reduce((sum, item) => sum + item.quantity * item.price, 0);
  const total = subtotal + shipping + tax;
  if (!Number.isSafeInteger(total)) throw new Error('Toplam tutar desteklenen aralığı aşıyor.');
  return { subtotal, total };
}

export function ReceiptCheckout({
  items,
  storeName = 'SKYWINGS',
  orderNumber = 'ONAY',
  currency = 'TRY',
  locale = 'tr-TR',
  shipping = 0,
  tax = 0,
  onPay,
  successMessage = 'Ödeme tamamlandı. İyi uçuşlar dileriz!',
  className = '',
  style,
}) {
  const orderKey = JSON.stringify([items, currency, shipping, tax, orderNumber]);
  return (
    <ReceiptBody
      key={orderKey}
      items={items}
      storeName={storeName}
      orderNumber={orderNumber}
      currency={currency}
      locale={locale}
      shipping={shipping}
      tax={tax}
      onPay={onPay}
      successMessage={successMessage}
      className={className}
      style={style}
    />
  );
}

function ReceiptBody({
  items,
  storeName,
  orderNumber,
  currency,
  locale,
  shipping,
  tax,
  onPay,
  successMessage,
  className,
  style,
}) {
  const [status, setStatus] = useState('idle'); // 'idle' | 'paying' | 'paid' | 'error'
  const [errorText, setErrorText] = useState('');
  const [print, setPrint] = useState(0);
  const [instant, setInstant] = useState(false);
  const busy = useRef(false);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const { subtotal, total } = calculateReceipt(items, shipping, tax);
  const formatter = new Intl.NumberFormat(locale, { style: 'currency', currency });
  const factor = 10 ** (formatter.resolvedOptions().maximumFractionDigits ?? 2);
  const money = (amount) => formatter.format(amount / factor);

  async function pay() {
    if (busy.current) return;
    busy.current = true;
    setErrorText('');
    setStatus('paying');
    try {
      await onPay({
        orderNumber,
        items: items.map((item) => ({ ...item })),
        subtotal,
        shipping,
        tax,
        total,
        currency,
      });
      if (mounted.current) setStatus('paid');
    } catch (err) {
      busy.current = false;
      if (mounted.current) {
        setErrorText(err?.message || 'Ödeme tamamlanamadı. Lütfen tekrar deneyiniz.');
        setStatus('error');
      }
    }
  }

  return (
    <section className={`rt-checkout ${className}`} style={style} aria-label={`${storeName} ödeme makbuzu`}>
      <style>{styles}</style>
      <div className="rt-printer" aria-hidden="true">
        <div className="rt-slot" />
        <span className="rt-light" />
      </div>
      <div className="rt-feed">
        <article key={print} className={`rt-paper${instant ? ' rt-instant' : ''}`}>
          <header className="rt-heading">
            <h2>{storeName}</h2>
            <p className="rt-script">e-bilet makbuzu</p>
          </header>
          <div className="rt-meta">
            <span>İŞLEM: {orderNumber}</span>
            <span>ÖDEME</span>
          </div>
          <div className="rt-columns" aria-hidden="true">
            <span>HİZMET / ADET</span>
            <span>TUTAR</span>
          </div>
          <ul className="rt-items">
            {items.map((item, index) => (
              <li key={`${item.id}-${index}`}>
                <span className="rt-index">{String(index + 1).padStart(2, '0')}</span>
                <div className="rt-product">
                  <span>{item.name}</span>
                  <small>
                    {item.description ? `${item.description} · ` : ''}ADET {item.quantity}
                  </small>
                </div>
                <span className="rt-price">{money(item.price * item.quantity)}</span>
              </li>
            ))}
          </ul>
          <dl className="rt-summary">
            <div>
              <dt>Ara Toplam</dt>
              <dd>{money(subtotal)}</dd>
            </div>
            <div>
              <dt>Hizmet Bedeli</dt>
              <dd>{shipping ? money(shipping) : 'Dahil'}</dd>
            </div>
            {tax > 0 && (
              <div>
                <dt>Vergiler</dt>
                <dd>{money(tax)}</dd>
              </div>
            )}
            <div className="rt-total">
              <dt>Toplam</dt>
              <dd>{money(total)}</dd>
            </div>
          </dl>
          {status !== 'paid' && (
            <button
              type="button"
              className="rt-pay"
              onClick={pay}
              disabled={status === 'paying'}
              aria-busy={status === 'paying'}
            >
              {status === 'paying'
                ? 'İşleniyor…'
                : `${status === 'error' ? 'Tekrar Dene' : 'Ödemeyi Onayla'} (${money(total)})`}
            </button>
          )}
          <div className="rt-status" role="status" aria-atomic="true">
            {status === 'paid' && (
              <>
                <strong className="rt-stamp">ÖDENDİ</strong>
                <span>{successMessage}</span>
              </>
            )}
            {status === 'error' && <span style={{ color: '#b91c1c', fontWeight: '700' }}>{errorText}</span>}
          </div>
        </article>
      </div>
      <button
        type="button"
        className="rt-reprint"
        disabled={status === 'paying'}
        onClick={(event) => {
          setInstant(event.detail === 0);
          setPrint((value) => value + 1);
        }}
      >
        <span aria-hidden="true">↻</span> Fişi Yeniden Yazdır
      </button>
    </section>
  );
}

const styles = `
.rt-checkout{--rt-pay-ink:#0f172a;width:min(100%,460px);margin:0 auto;position:relative;isolation:isolate;color:#242225;font-family:'Courier New',monospace;font-weight:600;-webkit-font-smoothing:antialiased}
.rt-checkout *{box-sizing:border-box}
.rt-printer{height:76px;position:relative;z-index:3;border-radius:15px;border:1px solid #c5c3c6;background:linear-gradient(180deg,#efedf0 0%,#a09fa1 5%,#f2f1f1 12%,#c9c8ca 26%,#99999d 56%,#b4b3b6 90%,#8d8b8e 100%);box-shadow:0 3px 3px #0005,0 14px 24px rgba(15,23,42,0.22),inset 0 0 0 5px #ffffff38,inset 0 1px 2px 2px #fff9}
.rt-slot{position:absolute;left:8%;right:8%;top:36px;height:7px;border-radius:8px;background:#17151a;box-shadow:0 -2px 2px #0005,0 2px 1px #fff9,inset 0 2px 2px #000}
.rt-light{position:absolute;width:6px;height:6px;right:5%;top:37px;border-radius:50%;background:#4ade80;box-shadow:0 0 6px #4ade80}
.rt-feed{position:relative;z-index:4;margin:-35px auto 0;width:82%;overflow:hidden;padding-bottom:18px;filter:drop-shadow(0 13px 10px rgba(15,23,42,0.25));pointer-events:none}
.rt-paper{pointer-events:auto;background:linear-gradient(180deg,#a8a7a5 0,#e4e3df 9px,#fdfcf8 35px,#faf9f5 70%,#f0efeb 100%);padding:20px 22px 22px;clip-path:polygon(0 0,100% 0,100% calc(100% - 9px),98% 100%,95% calc(100% - 9px),92% 100%,89% calc(100% - 9px),86% 100%,83% calc(100% - 9px),80% 100%,77% calc(100% - 9px),74% 100%,71% calc(100% - 9px),68% 100%,65% calc(100% - 9px),62% 100%,59% calc(100% - 9px),56% 100%,53% calc(100% - 9px),50% 100%,47% calc(100% - 9px),44% 100%,41% calc(100% - 9px),38% 100%,35% calc(100% - 9px),32% 100%,29% calc(100% - 9px),26% 100%,23% calc(100% - 9px),20% 100%,17% calc(100% - 9px),14% 100%,11% calc(100% - 9px),8% 100%,5% calc(100% - 9px),2% 100%,0 calc(100% - 9px));animation:rt-feed 1400ms cubic-bezier(.77,0,.175,1) both}
.rt-instant{animation:none}
@keyframes rt-feed{from{transform:translateY(calc(-100% + 15px))}to{transform:translateY(0)}}
.rt-heading{text-align:center;container-type:inline-size;padding-inline:4px}
.rt-heading h2{margin:0 0 .12em;font:900 clamp(26px,12.5cqi,42px)/1 "Arial Black","Helvetica Neue",Arial,sans-serif;letter-spacing:-.02em;white-space:nowrap;color:#0f172a}
.rt-script{font:italic 23px/1.2 'Snell Roundhand','Brush Script MT',cursive;margin:0 0 10px;color:#2563eb}
.rt-meta{display:flex;justify-content:space-between;gap:8px;border-block:2px dotted #777;padding:7px 0;font-size:11px;letter-spacing:0.5px}
.rt-columns{display:flex;justify-content:space-between;font-size:11px;letter-spacing:0.5px;color:#77716f;margin-top:12px}
.rt-items{list-style:none;padding:0;margin:4px 0 9px}
.rt-items li{display:flex;align-items:start;gap:10px;padding:7px 0}
.rt-index{font-size:10px;color:#77716f;padding-top:3px}
.rt-product{flex:1;min-width:0;font-size:13px;line-height:1.3}
.rt-product>span{display:block;overflow-wrap:anywhere}
.rt-product small{display:block;font-size:11px;letter-spacing:.5px;color:#64748b;margin-top:4px}
.rt-price{font-size:12px;padding-top:1px;white-space:nowrap}
.rt-summary{border-top:2px dotted #777;margin:0;padding:8px 0 10px;font-size:11px}
.rt-summary>div{display:flex;justify-content:space-between;gap:12px;margin:7px 0}
.rt-summary dd{margin:0}
.rt-summary .rt-total{font-weight:bold;font-size:20px;border-top:1px solid #b7b2ac;margin-top:14px;padding-top:15px}
.rt-pay{font-family:inherit;font-size:13px;font-weight:700;display:block;text-align:center;width:100%;border:0;border-radius:8px;padding:14px 16px;color:#ffffff;background:#2563eb;cursor:pointer;transition:transform 140ms ease,background 140ms ease}
.rt-pay:disabled{cursor:default}
.rt-pay[aria-busy=true]{opacity:.7}
.rt-pay:active:not(:disabled){transform:scale(.98)}
.rt-status:empty{margin:0;min-height:0}
.rt-stamp{display:table;margin:0 auto 6px;padding:4px 12px 3px 14px;border:2px solid #10b981;border-radius:4px;color:#10b981;font:900 24px/1 Arial,sans-serif;letter-spacing:3px}
.rt-status{font-size:12px;line-height:1.5;text-align:center;min-height:24px;margin:9px 0 6px;letter-spacing:.5px;color:#0f172a}
.rt-reprint{display:block;margin:4px auto 0;border:0;background:transparent;color:#475569;font:11px 'Courier New',monospace;font-weight:700;letter-spacing:0.5px;cursor:pointer;padding:8px 12px}
.rt-reprint span{font-size:15px;vertical-align:-1px;margin-right:5px}
.rt-reprint:disabled{opacity:.5;cursor:default}
@media(hover:hover) and (pointer:fine){.rt-pay:hover:not(:disabled){background:#1d4ed8}.rt-reprint:hover{color:#0f172a}}
`;

export default ReceiptCheckout;