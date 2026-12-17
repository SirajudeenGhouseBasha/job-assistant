import request from 'supertest';
import { describe, expect, it } from 'vitest';

import { createApp } from '../../app.js';

describe('company research API validation', () => {
  it('validates pagination before querying company records', async () => {
    const response = await request(createApp()).get(
      '/api/v1/company-intelligence/companies?page=0',
    );
    expect(response.status).toBe(400);
  });

  it('requires source attribution when manually entering contacts', async () => {
    const response = await request(createApp())
      .post('/api/v1/company-intelligence/companies/company-1/contacts')
      .send({ fullName: 'A Contact', workEmail: 'contact@example.test' });
    expect(response.status).toBe(400);
  });
});
