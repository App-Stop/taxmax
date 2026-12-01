import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

let server, campaigns, attribution, onboarding, auth, api;
const memoryStorage = () => {
  const values = new Map();
  return { getItem: (key) => values.get(key) ?? null, setItem: (key, value) => values.set(key, String(value)), removeItem: (key) => values.delete(key), clear: () => values.clear() };
};
const jwt = (type) => `test.${Buffer.from(JSON.stringify({ type, exp: 9999999999 })).toString('base64url')}.test`;
const success = (data) => Response.json({ success: true, data }, { status: 201 });
const originalFetch = globalThis.fetch;
const original = { _id: 'campaign-1', title: 'Spring Promo', slug: 'spring-promo', expiresAt: '2025-01-01T12:30:00.000Z' };
const future = { title: 'Spring Promo', slug: '', expiresAt: '2030-01-31' };
const now = Date.parse('2026-11-27T12:00:00Z');

before(async () => {
  globalThis.localStorage = memoryStorage();
  globalThis.sessionStorage = memoryStorage();
  server = await createServer({ server: { middlewareMode: true }, appType: 'custom' });
  campaigns = await server.ssrLoadModule('/src/services/campaigns.js');
  attribution = await server.ssrLoadModule('/src/services/campaignAttribution.js');
  onboarding = await server.ssrLoadModule('/src/services/onboarding.js');
  auth = await server.ssrLoadModule('/src/services/auth.js');
  api = await server.ssrLoadModule('/src/services/api.js');
});
after(async () => { globalThis.fetch = originalFetch; await server?.close(); });
beforeEach(() => {
  attribution.clearCampaignToken(attribution.getCampaignToken());
  localStorage.clear();
  sessionStorage.clear();
  api.setUnauthorizedHandler(null);
  globalThis.window = {
    location: { search: '', pathname: '/onboarding', hash: '#signup' },
    history: { state: { test: true }, replaceState(state, unused, url) { this.replaced = { state, url }; } },
  };
});

test('creation omits an automatic slug and uses end of the selected day in UTC', () => {
  const result = campaigns.campaignPayload(future, null, now);
  assert.deepEqual(result.errors, {});
  assert.deepEqual(result.body, { title: 'Spring Promo', expiresAt: '2030-01-31T23:59:59.000Z' });
});
test('title-only editing preserves the original slug and exact expired timestamp', () => {
  const result = campaigns.campaignPayload({ title: 'Renamed campaign', slug: original.slug, expiresAt: '2025-01-01' }, original, now);
  assert.deepEqual(result, { errors: {}, body: { title: 'Renamed campaign' } });
});
test('unchanged edits send no fields and changing the slug sends only the new slug', () => {
  const values = { title: original.title, slug: original.slug, expiresAt: '2025-01-01' };
  assert.deepEqual(campaigns.campaignPayload(values, original, now).body, {});
  assert.deepEqual(campaigns.campaignPayload({ ...values, slug: 'new-link' }, original, now).body, { slug: 'new-link' });
});
test('validates malformed, past and impossible dates without throwing', () => {
  for (const expiresAt of ['', 'bad', '2026-02-30', '2020-01-01', '2030-02-30']) {
    assert.ok(campaigns.campaignPayload({ ...future, expiresAt }, null, now).errors.expiresAt, expiresAt);
  }
  assert.equal(campaigns.campaignPayload({ ...future, expiresAt: '2026-11-27' }, null, now).errors.expiresAt, undefined);
});
test('validates title and slug boundaries and requires a custom slug for symbols', () => {
  for (const title of ['x', 'x'.repeat(121)]) assert.ok(campaigns.campaignPayload({ ...future, title }, null, now).errors.title);
  for (const slug of ['A-link', 'double--hyphen', '-edge', 'edge-', 'a', 'a'.repeat(81), 'has space']) {
    assert.ok(campaigns.campaignPayload({ ...future, slug }, null, now).errors.slug, slug);
  }
  assert.ok(campaigns.campaignPayload({ ...future, title: '!!!' }, null, now).errors.slug);
  assert.deepEqual(campaigns.campaignPayload({ ...future, title: '!!!', slug: 'custom-link' }, null, now).errors, {});
});
test('capture persists attribution and cleans only campaign parameters, preserving history and hash', () => {
  window.location.search = '?utm_source=flyer&campaignToken=encoded.token&campaignStatus=expired';
  assert.deepEqual(attribution.captureCampaignArrival(), { arrived: true, status: null });
  assert.equal(sessionStorage.getItem('campaignToken'), 'encoded.token');
  assert.deepEqual(window.history.replaced, { state: { test: true }, url: '/onboarding?utm_source=flyer#signup' });
});
test('expired/deleted links clear stale attribution and direct reloads retain a stored token', () => {
  for (const status of ['expired', 'not_found']) {
    sessionStorage.setItem('campaignToken', 'old');
    window.location.search = `?campaignStatus=${status}`;
    assert.equal(attribution.captureCampaignArrival().status, status);
    assert.equal(attribution.getCampaignToken(), null);
  }
  sessionStorage.setItem('campaignToken', 'from-before-reload');
  window.location.search = '';
  assert.equal(attribution.captureCampaignArrival().arrived, false);
  assert.equal(attribution.getCampaignToken(), 'from-before-reload');
});
test('attribution still works in memory if session storage is blocked', () => {
  const savedStorage = globalThis.sessionStorage;
  globalThis.sessionStorage = { getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); }, removeItem() { throw Error('blocked'); } };
  try {
    window.location.search = '?campaignToken=memory-token';
    attribution.captureCampaignArrival();
    assert.equal(attribution.getCampaignToken(), 'memory-token');
    attribution.clearCampaignToken('memory-token');
    assert.equal(attribution.getCampaignToken(), null);
  } finally { globalThis.sessionStorage = savedStorage; }
});
test('new starts send attribution and concurrent starts share one request, retaining it until verification', async () => {
  const token = jwt('onboarding');
  sessionStorage.setItem('campaignToken', 'campaign-token');
  const bodies = [];
  globalThis.fetch = async (url, options) => { bodies.push(JSON.parse(options.body)); return success({ onboardingToken: token }); };
  assert.deepEqual(await Promise.all([onboarding.ensureOnboardingToken(), onboarding.ensureOnboardingToken()]), [token, token]);
  assert.deepEqual(bodies, [{ campaignToken: 'campaign-token' }]);
  assert.equal(attribution.getCampaignToken(), 'campaign-token');
  assert.equal(await onboarding.ensureOnboardingToken(), token);
  assert.equal(bodies.length, 1);
});
test('existing drafts are reused without making a request or consuming a new campaign token', async () => {
  localStorage.setItem('taxmax_onboarding_token', jwt('onboarding'));
  sessionStorage.setItem('campaignToken', 'later-campaign');
  globalThis.fetch = () => { throw Error('Must not request a new draft'); };
  assert.equal(await onboarding.ensureOnboardingToken(), jwt('onboarding'));
  assert.equal(attribution.getCampaignToken(), 'later-campaign');
});
test('failed starts retain attribution and permit a successful retry', async () => {
  sessionStorage.setItem('campaignToken', 'retry-token');
  globalThis.fetch = async () => Response.json({ success: false }, { status: 429 });
  await assert.rejects(onboarding.ensureOnboardingToken(), /Too many requests/);
  assert.equal(attribution.getCampaignToken(), 'retry-token');
  globalThis.fetch = async (url, options) => { assert.deepEqual(JSON.parse(options.body), { campaignToken: 'retry-token' }); return success({ onboardingToken: jwt('onboarding') }); };
  await onboarding.ensureOnboardingToken();
  assert.equal(attribution.getCampaignToken(), 'retry-token');
});
test('a tokenless start sends an empty body; backend-ignored invalid tokens do not block signup', async () => {
  const bodies = [];
  globalThis.fetch = async (url, options) => { bodies.push(JSON.parse(options.body)); return success({ onboardingToken: jwt('onboarding') }); };
  await onboarding.ensureOnboardingToken();
  onboarding.clearOnboarding();
  sessionStorage.setItem('campaignToken', 'invalid-or-expired');
  await onboarding.ensureOnboardingToken();
  assert.deepEqual(bodies, [{}, { campaignToken: 'invalid-or-expired' }]);
  assert.equal(attribution.getCampaignToken(), 'invalid-or-expired');
});

const customerData = { token: jwt('customer'), accountType: 'customer', user: { _id: 'customer-1', email: 'new@example.test' }, isNewAccount: true };

test('email OTP verification sends campaign attribution and clears it after success', async () => {
  window.location.search = '?campaignToken=email-campaign';
  attribution.captureCampaignArrival();
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ path: new URL(url).pathname, body: JSON.parse(options.body) });
    return success(customerData);
  };
  await auth.sendCode(' new@example.test ');
  const result = await auth.verifyCode(' new@example.test ', '123456');
  assert.deepEqual(calls, [
    { path: '/auth/otp/request', body: { identifier: 'new@example.test' } },
    { path: '/auth/otp/verify', body: { identifier: 'new@example.test', code: '123456', campaignToken: 'email-campaign' } },
  ]);
  assert.equal(result.accountType, 'customer');
  assert.equal(localStorage.getItem('taxmax_token'), customerData.token);
  assert.equal(attribution.getCampaignToken(), null);
});

test('switching from an uncompleted document draft to email signup retains attribution', async () => {
  sessionStorage.setItem('campaignToken', 'switch-campaign');
  globalThis.fetch = async () => success({ onboardingToken: jwt('onboarding') });
  await onboarding.ensureOnboardingToken();
  globalThis.fetch = async (url, options) => {
    assert.equal(new URL(url).pathname, '/auth/otp/verify');
    assert.equal(JSON.parse(options.body).campaignToken, 'switch-campaign');
    return success(customerData);
  };
  await auth.verifyCode('new@example.test', '123456');
  assert.equal(attribution.getCampaignToken(), null);
});

test('verification of a resumed onboarding draft sends newly arrived attribution without restarting it', async () => {
  localStorage.setItem('taxmax_onboarding_token', jwt('onboarding'));
  sessionStorage.setItem('campaignToken', 'resumed-campaign');
  globalThis.fetch = async (url, options) => {
    assert.equal(new URL(url).pathname, '/onboarding/verify');
    assert.equal(options.headers.Authorization, `Bearer ${jwt('onboarding')}`);
    assert.deepEqual(JSON.parse(options.body), { code: '123456', campaignToken: 'resumed-campaign' });
    return success(customerData);
  };
  await onboarding.ensureOnboardingToken();
  await onboarding.verifySignup('123456');
  assert.equal(onboarding.getOnboardingToken(), null);
  assert.equal(attribution.getCampaignToken(), null);
});

test('verification failures retain attribution for retry in both signup paths', async () => {
  const verify = [() => auth.verifyCode('new@example.test', '123456'), () => onboarding.verifySignup('123456')];
  for (const run of verify) {
    for (const status of [401, 429, 500]) {
      sessionStorage.setItem('campaignToken', 'retry-verification');
      globalThis.fetch = async () => Response.json({ success: false, message: 'Invalid or expired code' }, { status });
      await assert.rejects(run(), (error) => error.status === status);
      assert.equal(attribution.getCampaignToken(), 'retry-verification');
    }
    globalThis.fetch = async (url, options) => {
      assert.equal(JSON.parse(options.body).campaignToken, 'retry-verification');
      return success(customerData);
    };
    await run();
    assert.equal(attribution.getCampaignToken(), null);
  }
});

test('direct verification omits campaignToken in both signup paths', async () => {
  globalThis.fetch = async (url, options) => {
    assert.equal(Object.hasOwn(JSON.parse(options.body), 'campaignToken'), false);
    return success(customerData);
  };
  await auth.verifyCode('new@example.test', '123456');
  await onboarding.verifySignup('123456');
});

test('successful verification clears ignored attribution for existing customers and team logins', async () => {
  for (const data of [
    { ...customerData, isNewAccount: false },
    { token: jwt('team'), accountType: 'team', member: { _id: 'team-1', email: 'team@example.test', role: 'admin' } },
  ]) {
    sessionStorage.setItem('campaignToken', 'ignored-by-backend');
    globalThis.fetch = async () => success(data);
    const result = await auth.verifyCode('login@example.test', '123456');
    assert.equal(result.accountType, data.accountType);
    assert.equal(attribution.getCampaignToken(), null);
  }
});

test('a newer campaign arriving during verification is preserved in both signup paths', async () => {
  for (const run of [() => auth.verifyCode('new@example.test', '123456'), () => onboarding.verifySignup('123456')]) {
    window.location.search = '?campaignToken=first-campaign';
    attribution.captureCampaignArrival();
    globalThis.fetch = async (url, options) => {
      assert.equal(JSON.parse(options.body).campaignToken, 'first-campaign');
      window.location.search = '?campaignToken=newer-campaign';
      attribution.captureCampaignArrival();
      return success(customerData);
    };
    await run();
    assert.equal(attribution.getCampaignToken(), 'newer-campaign');
  }
});
test('a newer campaign arriving during a pending start is not discarded', async () => {
  sessionStorage.setItem('campaignToken', 'first');
  globalThis.fetch = async () => { sessionStorage.setItem('campaignToken', 'second'); return success({ onboardingToken: jwt('onboarding') }); };
  await onboarding.ensureOnboardingToken();
  assert.equal(attribution.getCampaignToken(), 'second');
});
test('QR fetch uses the API URL verbatim, preserves its query, authenticates, and returns a PNG blob', async () => {
  localStorage.setItem('taxmax_token', 'team-token');
  const qrUrl = `${api.API_BASE_URL}/campaigns/c1/qr.png?version=2`;
  globalThis.fetch = async (url, options) => {
    assert.equal(url, `${qrUrl}&disposition=inline`);
    assert.equal(options.headers.Authorization, 'Bearer team-token');
    assert.equal(options.headers.Accept, 'image/png');
    return new Response(new Blob(['png-image'], { type: 'image/png' }));
  };
  assert.equal((await campaigns.fetchCampaignQr({ qrUrl })).type, 'image/png');
});
test('QR errors retain status and validation detail, and expired team sessions sign out', async () => {
  localStorage.setItem('taxmax_token', 'team-token');
  let signedOut = false;
  api.setUnauthorizedHandler(() => { signedOut = true; });
  const qrUrl = `${api.API_BASE_URL}/campaigns/c1/qr.png`;
  for (const status of [401, 403, 404, 409, 422, 429, 500]) {
    globalThis.fetch = async () => Response.json({ success: false, message: 'API error', error: [{ path: 'body.slug', message: 'Pick another slug' }] }, { status });
    await assert.rejects(campaigns.fetchCampaignQr({ qrUrl }), (error) => error.status === status && error.fieldErrors[0].path === 'body.slug');
  }
  assert.equal(signedOut, true);
});
test('rejects missing/empty/non-PNG QR responses and prevents sending team tokens to another origin', async () => {
  await assert.rejects(campaigns.fetchCampaignQr({}), /no QR image/);
  const qrUrl = `${api.API_BASE_URL}/campaigns/c1/qr.png`;
  for (const blob of [new Blob([], { type: 'image/png' }), new Blob(['<html>'], { type: 'text/html' })]) {
    globalThis.fetch = async () => new Response(blob);
    await assert.rejects(campaigns.fetchCampaignQr({ qrUrl }), /QR image could not be loaded/);
  }
  globalThis.fetch = () => { throw Error('Must not send a token to this origin'); };
  await assert.rejects(campaigns.fetchCampaignQr({ qrUrl: 'https://untrusted.example/qr.png' }), /invalid resource URL/);
});
test('unfiltered campaign requests omit empty, missing and whitespace-only search parameters', async () => {
  globalThis.fetch = async (url) => {
    const params = new URL(url).searchParams;
    assert.equal(params.has('search'), false);
    assert.equal(params.get('page'), '1');
    assert.equal(params.get('limit'), '20');
    return success([]);
  };
  for (const options of [undefined, {}, { search: '' }, { search: ' \t\n ' }, { search: null }]) {
    assert.deepEqual((await campaigns.listCampaigns(options)).data, []);
  }
});

test('CRUD encodes IDs, includes the team token and sends only requested fields', async () => {
  localStorage.setItem('taxmax_token', 'team-token');
  const calls = [];
  globalThis.fetch = async (url, options) => { calls.push({ url, method: options.method, body: options.body }); assert.equal(options.headers.Authorization, 'Bearer team-token'); return success({ _id: 'c1' }); };
  await campaigns.listCampaigns({ search: '  A & B  ', page: 2, limit: 20 });
  await campaigns.createCampaign({ title: 'New', expiresAt: '2030-01-01T23:59:59.000Z' });
  await campaigns.getCampaign('id/with spaces');
  await campaigns.updateCampaign('c1', { title: 'Renamed' });
  await campaigns.deleteCampaign('c1');
  assert.equal(new URL(calls[0].url).searchParams.get('search'), 'A & B');
  assert.ok(calls[2].url.endsWith('/campaigns/id%2Fwith%20spaces'));
  assert.deepEqual(JSON.parse(calls[3].body), { title: 'Renamed' });
  assert.equal(calls[4].method, 'DELETE');
});
