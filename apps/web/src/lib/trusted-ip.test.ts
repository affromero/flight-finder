import { describe, it, expect, afterEach } from 'vitest';
import { getClientIp, getForwardedClientIp, getHouseholdClientIp } from './trusted-ip';

function makeRequest(headers: Record<string, string>): Request {
  return new Request('http://localhost/', { headers });
}

const ORIGINAL = process.env.TRUSTED_FORWARDED_FOR;

afterEach(() => {
  if (ORIGINAL === undefined) {
    delete process.env.TRUSTED_FORWARDED_FOR;
  } else {
    process.env.TRUSTED_FORWARDED_FOR = ORIGINAL;
  }
});

describe('getClientIp (trusted proxy, default)', () => {
  it('reads the first x-forwarded-for hop', () => {
    delete process.env.TRUSTED_FORWARDED_FOR;
    const req = makeRequest({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' });
    expect(getClientIp(req)).toBe('203.0.113.7');
  });

  it('falls back to x-real-ip when x-forwarded-for is absent', () => {
    delete process.env.TRUSTED_FORWARDED_FOR;
    const req = makeRequest({ 'x-real-ip': '198.51.100.4' });
    expect(getClientIp(req)).toBe('198.51.100.4');
  });

  it('treats TRUSTED_FORWARDED_FOR=true the same as default', () => {
    process.env.TRUSTED_FORWARDED_FOR = 'true';
    const req = makeRequest({ 'x-forwarded-for': '203.0.113.9' });
    expect(getClientIp(req)).toBe('203.0.113.9');
  });

  it('uses a loopback fallback when no forwarding headers exist', () => {
    delete process.env.TRUSTED_FORWARDED_FOR;
    expect(getClientIp(makeRequest({}))).toBe('127.0.0.1');
  });
});

describe('getHouseholdClientIp', () => {
  it.each(['not-an-address', '203.0.113.7:8000', '2001:db8::1%en0', '203.0.113.7, 203.0.113.8'])(
    'ignores %s even if a fallback header is present',
    value => {
      process.env.TRUSTED_FORWARDED_FOR = 'true';
      const request = makeRequest({ 'x-forwarded-for': value, 'x-real-ip': '203.0.113.7' });
      expect(getHouseholdClientIp(request)).toBeUndefined();
    },
  );
});

describe('getForwardedClientIp', () => {
  it('returns the address the proxy forwarded, loopback included', () => {
    delete process.env.TRUSTED_FORWARDED_FOR;
    expect(getForwardedClientIp(makeRequest({ 'x-forwarded-for': '203.0.113.7, 10.0.0.1' }))).toBe('203.0.113.7');
    expect(getForwardedClientIp(makeRequest({ 'x-real-ip': '127.0.0.1' }))).toBe('127.0.0.1');
  });

  it('returns nothing when the request carries no forwarded address', () => {
    delete process.env.TRUSTED_FORWARDED_FOR;
    expect(getForwardedClientIp(makeRequest({}))).toBeUndefined();
    expect(getForwardedClientIp(makeRequest({ 'x-real-ip': ' ' }))).toBeUndefined();
  });

  it('returns nothing without a trusted proxy, whatever the headers claim', () => {
    process.env.TRUSTED_FORWARDED_FOR = 'false';
    expect(getForwardedClientIp(makeRequest({ 'x-forwarded-for': '9.9.9.9' }))).toBeUndefined();
    expect(getForwardedClientIp(makeRequest({ 'x-real-ip': '9.9.9.9' }))).toBeUndefined();
  });
});

describe('getClientIp (no trusted proxy)', () => {
  it('ignores x-forwarded-for and collapses to a single bucket', () => {
    process.env.TRUSTED_FORWARDED_FOR = 'false';
    const a = getClientIp(makeRequest({ 'x-forwarded-for': '1.1.1.1' }));
    const b = getClientIp(makeRequest({ 'x-forwarded-for': '2.2.2.2' }));
    const c = getClientIp(makeRequest({ 'x-real-ip': '3.3.3.3' }));
    expect(a).toBe(b);
    expect(b).toBe(c);
  });

  it('does not return any attacker-supplied IP value', () => {
    process.env.TRUSTED_FORWARDED_FOR = 'false';
    const spoofed = getClientIp(makeRequest({ 'x-forwarded-for': '9.9.9.9' }));
    expect(spoofed).not.toBe('9.9.9.9');
  });
});
