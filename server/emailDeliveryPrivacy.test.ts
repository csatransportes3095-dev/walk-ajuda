import { describe, expect, it } from 'vitest';
import { emailStatusCliente } from './emailTemplates';

describe('delivery notification privacy', () => {
  it('does not render sensitive legacy data or free-form delivery notes', () => {
    const opts = {
      siteTitle: 'H2 COLOMBIANO',
      statusLabel: 'Entregue',
      orderNumber: 123,
      deliveryNotification: true,
      description: 'PRIVATE_DESCRIPTION_SENTINEL',
      note: 'PRIVATE_NOTE_SENTINEL',
      loginData: 'PRIVATE_LEGACY_SENTINEL',
      service: 'PRIVATE_SERVICE_SENTINEL',
      pedidoHtml: 'PRIVATE_HTML_SENTINEL',
    };
    const html = emailStatusCliente(opts);
    expect(html).not.toContain('PRIVATE_');
    expect(html).toContain('#123');
    expect(html).toContain('https://h2colombiano.com/pedido-status/123');
    expect(html).not.toContain('/acompanhar');
  });
  it('keeps both the full CNH and its masked six-digit form out of delivery email HTML', () => {
    // Synthetic fixtures only. Cover legacy HTML and free-text paths.
    const full = '01234567890', lastSix = '567890';
    const html = emailStatusCliente({
      siteTitle: 'H2 COLOMBIANO', statusLabel: 'Entregue', orderNumber: 123,
      deliveryNotification: true,
      description: 'CNH ' + full, note: 'CNH ' + lastSix,
      pedidoHtml: '<p>Código de Habilitação CNH: ' + lastSix + '</p>',
    });
    expect(html).not.toContain(full);
    expect(html).not.toContain(lastSix);
    expect(html).not.toContain('Código de Habilitação CNH');
    expect(html).toContain('https://h2colombiano.com/pedido-status/123');
  });
  it('uses a neutral receipt search when the number is missing or invalid', () => {
    for (const orderNumber of [undefined, '123/other', '1\" onclick=\"x']) {
      const html = emailStatusCliente({ siteTitle: 'H2 COLOMBIANO', statusLabel: 'Entregue', deliveryNotification: true, orderNumber });
      expect(html).toContain('href="https://h2colombiano.com/pedido-status"');
      expect(html).not.toContain('onclick=');
    }
  });
  it('preserves ordinary status notes and descriptions', () => {
    const html = emailStatusCliente({
      siteTitle: 'H2 COLOMBIANO',
      statusLabel: 'Em andamento',
      description: 'ordinary description',
      note: 'ordinary note',
    });
    expect(html).toContain('ordinary description');
    expect(html).toContain('ordinary note');
  });
});
