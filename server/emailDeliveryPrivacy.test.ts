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
    };
    const html = emailStatusCliente(opts);
    expect(html).not.toContain('PRIVATE_');
    expect(html).toContain('#123');
    expect(html).toContain('https://h2colombiano.com/acompanhar');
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
