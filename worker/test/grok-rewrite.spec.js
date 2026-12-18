import { afterEach, describe, expect, it, vi } from 'vitest';
import worker from '../src/index.js';

const ENV = { XAI_API_KEY: 'server-secret-test-only', XAI_BASE_URL: 'https://api.x.ai/v1', XAI_MODEL: 'grok-4.7' };

function request(payload, origin = 'https://anthonymankaho.github.io') {
  return new Request('https://worker.test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(origin ? { Origin: origin } : {}) },
    body: JSON.stringify({ action: 'grok-rewrite', payload }),
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('grok-rewrite', () => {
  it('returns the rewritten sentence and does not send the secret back', async () => {
    const fetchMock = vi.fn(async () => Response.json({
      choices: [{ message: { content: 'Being management fee to MSC for November 2026.' } }],
    }));
    vi.stubGlobal('fetch', fetchMock);
    const response = await worker.fetch(request({ company: 'GPL', field: 'Description', text: 'management fee nov msc' }), ENV);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true, text: 'Being management fee to MSC for November 2026.' });
    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.model).toBe('grok-4.7');
    expect(body.messages[1].content).toContain('management fee nov msc');
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBe('Bearer server-secret-test-only');
  });

  it('rejects a box that is not a wording field', async () => {
    const response = await worker.fetch(request({ company: 'GPL', field: 'Dr', text: '100' }), ENV);
    expect(response.status).toBe(400);
  });

  it('rejects a call from an unknown origin', async () => {
    const response = await worker.fetch(request({ company: 'GPL', field: 'Description', text: 'fee' }, 'https://evil.example'), ENV);
    expect(response.status).toBe(403);
  });
});
