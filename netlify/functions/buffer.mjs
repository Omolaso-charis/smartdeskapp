// SmartDesk -> Buffer bridge, served at /api/buffer.
//
// Two ways to reach Buffer:
//  1. "Connect with Buffer" (OAuth): each user signs in to their own Buffer account. Their tokens are sealed
//     (AES-GCM, key derived from BUFFER_CLIENT_SECRET) and kept on their device; the device sends the sealed
//     session back in the x-buffer-session header. Only this function can open it.
//  2. Owner key: BUFFER_API_KEY, used when a request has no session. Guarded by SMARTDESK_PASSCODE if set.
//
// GET  /api/buffer?action=status         -> { oauth, ownerKey, passRequired }
// GET  /api/buffer?action=auth-start     -> { url }  (Buffer sign-in page)
// GET  /api/buffer/callback              <- Buffer redirects here, then on to /#buffer-session=...
// GET  /api/buffer?action=channels       -> { channels, session? }
// POST /api/buffer  { channelId, orgId, service, text, mode, dueAt?, image? } -> { id, dueAt, session? }
//   mode: "now" | "queue" | "schedule" | "draft"; image: a data:image/... URL (optional)
// Whenever tokens were refreshed, the reply carries a new "session"; the app must keep it (refresh tokens are single-use).

import crypto from 'node:crypto';

export const config = { path: ['/api/buffer', '/api/buffer/callback'] };

const API = 'https://api.buffer.com';
const UPLOAD = 'https://uploads.buffer.com/uploads';
const AUTH = 'https://auth.buffer.com/auth';
const TOKEN = 'https://auth.buffer.com/token';
const SCOPES = 'posts:write posts:read account:read assets:write assets:read offline_access';
const MODES = { now: 'shareNow', queue: 'addToQueue', schedule: 'customScheduled', draft: 'addToQueue' };

const env = n => String(process.env[n] || '').trim();
const clientId = () => env('BUFFER_CLIENT_ID');
const clientSecret = () => env('BUFFER_CLIENT_SECRET');

function ownerKey() {
  const named = env('BUFFER_API_KEY') || env('BUFFER_ACCESS_TOKEN') || env('BUFFER_TOKEN') || env('BUFFER_KEY');
  if (named) return named;
  const k = Object.keys(process.env).find(n => /^BUFFER/i.test(n) && /KEY|TOKEN/i.test(n));
  return k ? env(k) : '';
}

const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
});

class ApiError extends Error { constructor(msg, status = 502, code) { super(msg); this.status = status; this.code = code; } }

/* ---------- Sealing (tokens never leave in readable form) ---------- */
const sealKey = () => crypto.createHash('sha256').update('smartdesk-buffer-session:' + clientSecret()).digest();
function seal(obj) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', sealKey(), iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), ct]).toString('base64url');
}
function unseal(s) {
  try {
    const b = Buffer.from(String(s), 'base64url');
    const d = crypto.createDecipheriv('aes-256-gcm', sealKey(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8'));
  } catch { return null; }
}

/* ---------- OAuth ---------- */
const redirectUri = req => new URL('/api/buffer/callback', req.url).toString();
const b64url = buf => Buffer.from(buf).toString('base64url');

function authStart(req) {
  if (!clientId() || !clientSecret()) throw new ApiError('Connect with Buffer is not set up on the server yet (BUFFER_CLIENT_ID and BUFFER_CLIENT_SECRET).', 500);
  const verifier = b64url(crypto.randomBytes(32));
  const challenge = b64url(crypto.createHash('sha256').update(verifier).digest());
  // The state carries the PKCE verifier, sealed, so no server storage is needed between the two steps.
  const state = seal({ v: verifier, t: Date.now() });
  const u = new URL(AUTH);
  u.search = new URLSearchParams({
    client_id: clientId(), redirect_uri: redirectUri(req), response_type: 'code', scope: SCOPES,
    state, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'consent'
  }).toString();
  return u.toString();
}

async function tokenRequest(params) {
  const r = await fetch(TOKEN, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: clientId(), client_secret: clientSecret(), ...params })
  });
  let j = null;
  try { j = await r.json(); } catch {}
  if (!r.ok || !j || !j.access_token) {
    const reconnect = j && /invalid_grant/.test(j.error || '');
    throw new ApiError((j && (j.error_description || j.error)) || `Buffer sign-in failed (${r.status})`, reconnect ? 401 : 502, reconnect ? 'reconnect' : undefined);
  }
  return { a: j.access_token, r: j.refresh_token || '', e: Date.now() + (Number(j.expires_in) || 3600) * 1000 };
}

async function callback(req) {
  const back = (frag) => new Response(null, { status: 302, headers: { location: new URL('/#' + frag, req.url).toString(), 'cache-control': 'no-store' } });
  const fail = msg => back('buffer-error=' + encodeURIComponent(msg));
  const q = new URL(req.url).searchParams;
  if (q.get('error')) return fail(q.get('error') === 'access_denied' ? 'You did not allow SmartDesk in Buffer.' : 'Buffer sign-in failed: ' + q.get('error'));
  const st = unseal(q.get('state'));
  if (!st || !st.v || Date.now() - st.t > 15 * 60 * 1000) return fail('That sign-in link expired. Tap Connect with Buffer again.');
  try {
    const tok = await tokenRequest({ grant_type: 'authorization_code', code: q.get('code') || '', redirect_uri: redirectUri(req), code_verifier: st.v });
    return back('buffer-session=' + seal(tok));
  } catch (e) { return fail(e.message); }
}

/* Work out which Buffer credential this request uses. Returns { token, session? } where session is a new sealed blob if refreshed. */
async function credentials(req) {
  const raw = req.headers.get('x-buffer-session');
  if (raw) {
    if (!clientSecret()) throw new ApiError('Connect with Buffer is not set up on the server.', 500);
    let s = unseal(raw);
    if (!s || !s.a) throw new ApiError('Your Buffer connection is no longer valid. Connect with Buffer again.', 401, 'reconnect');
    if (Date.now() > s.e - 60000) {
      if (!s.r) throw new ApiError('Your Buffer connection expired. Connect with Buffer again.', 401, 'reconnect');
      const t = await tokenRequest({ grant_type: 'refresh_token', refresh_token: s.r });
      s = { ...t, r: t.r || s.r };
      return { token: s.a, session: seal(s) };
    }
    return { token: s.a };
  }
  const key = ownerKey();
  if (!key) throw new ApiError('Tap Connect with Buffer to link your Buffer account.', 401, 'connect');
  const pass = env('SMARTDESK_PASSCODE');
  if (pass && (req.headers.get('x-smartdesk-pass') || '').trim() !== pass) throw new ApiError('Wrong or missing passcode.', 401, 'passcode');
  return { token: key };
}

/* ---------- Buffer API ---------- */
async function gql(token, query, variables) {
  const r = await fetch(API, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ query, variables })
  });
  if (r.status === 401) throw new ApiError('Buffer refused access. Connect with Buffer again.', 401, 'reconnect');
  const raw = await r.text();
  let j;
  try { j = JSON.parse(raw); } catch { throw new ApiError(`Buffer replied ${r.status}`); }
  if (j.errors && j.errors.length) throw new ApiError(j.errors.map(e => e.message).join('; '));
  if (!r.ok) throw new ApiError(`Buffer replied ${r.status}`);
  return j.data;
}

async function listChannels(token) {
  const d = await gql(token, 'query { account { organizations { id name } } }');
  const orgs = (d.account && d.account.organizations) || [];
  const out = [];
  for (const o of orgs) {
    const c = await gql(token,
      `query($id: OrganizationId!) { channels(input: { organizationId: $id }) {
         id name displayName service type descriptor isDisconnected isLocked organizationId } }`,
      { id: o.id });
    for (const ch of c.channels || []) out.push({ ...ch, orgName: o.name });
  }
  return out;
}

const b64 = s => Buffer.from(String(s), 'utf8').toString('base64');

async function uploadImage(token, dataUrl, orgId) {
  const m = /^data:(image\/(jpeg|jpg|png|webp));base64,(.+)$/i.exec(dataUrl || '');
  if (!m) throw new ApiError('The photo is not in a format Buffer accepts.', 400);
  const ext = m[2].toLowerCase() === 'jpeg' ? 'jpg' : m[2].toLowerCase();
  const bytes = Buffer.from(m[3], 'base64');
  const r = await fetch(UPLOAD, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${token}`,
      'tus-resumable': '1.0.0',
      'content-type': 'application/offset+octet-stream',
      'upload-length': String(bytes.length),
      'upload-metadata': `filename ${b64('smartdesk.' + ext)},organizationId ${b64(orgId)}`
    },
    body: bytes
  });
  const raw = await r.text();
  if (r.status === 403) throw new ApiError('Buffer did not allow the photo upload. Connect with Buffer again, or use a key with the assets:write scope.', 403);
  let a;
  try { a = JSON.parse(raw); } catch { a = null; }
  if (!r.ok || !a || !a.id) throw new ApiError((a && (a.message || a.error)) || `Photo upload failed (${r.status})`);
  return a.id;
}

const CREATE = `mutation($input: CreatePostInput!) {
  createPost(input: $input) {
    __typename
    ... on PostActionSuccess { post { id dueAt } }
    ... on MutationError { message }
  }
}`;

function metadataFor(service) {
  if (service === 'instagram') return { instagram: { type: 'post', shouldShareToFeed: true } };
  if (service === 'facebook') return { facebook: { type: 'post' } };
  return undefined;
}

async function createPost(token, b) {
  const mode = MODES[b.mode] || 'addToQueue';
  const input = { channelId: b.channelId, text: String(b.text || ''), schedulingType: 'automatic', mode, assets: [] };
  if (mode === 'customScheduled') input.dueAt = b.dueAt;
  if (b.mode === 'draft') input.saveToDraft = true;
  const meta = metadataFor(b.service);
  if (meta) input.metadata = meta;
  if (b.image) input.assets = [{ image: { id: await uploadImage(token, b.image, b.orgId) } }];

  let res = (await gql(token, CREATE, { input })).createPost;
  // Instagram personal profiles only allow reminder (notification) publishing.
  if (res && res.message && b.service === 'instagram' && /schedulingType|notification/i.test(res.message)) {
    res = (await gql(token, CREATE, { input: { ...input, schedulingType: 'notification' } })).createPost;
    if (res && res.post) res.post.reminder = true;
  }
  if (!res || !res.post) throw new ApiError((res && res.message) || 'Buffer did not create the post.', 400);
  return res.post;
}

/* ---------- Handler ---------- */
export default async (req) => {
  const url = new URL(req.url);
  if (url.pathname.endsWith('/callback')) return callback(req);
  const action = url.searchParams.get('action') || (req.method === 'POST' ? 'post' : 'status');

  if (action === 'status') return json(200, { oauth: !!(clientId() && clientSecret()), ownerKey: !!ownerKey(), passRequired: !!env('SMARTDESK_PASSCODE') });

  let session;
  try {
    if (action === 'auth-start') return json(200, { url: authStart(req) });
    const cred = await credentials(req);
    session = cred.session;
    if (action === 'channels' && req.method === 'GET') return json(200, { channels: await listChannels(cred.token), session });
    if (action === 'post' && req.method === 'POST') {
      let b;
      try { b = await req.json(); } catch { return json(400, { error: 'Bad request.', session }); }
      if (!b || !b.channelId) return json(400, { error: 'Pick a Buffer account to post to.', session });
      if (!String(b.text || '').trim() && !b.image) return json(400, { error: 'The post is empty.', session });
      if (b.mode === 'schedule' && !(b.dueAt && !isNaN(Date.parse(b.dueAt)))) return json(400, { error: 'The publish time is not valid.', session });
      if (b.image && !b.orgId) return json(400, { error: 'Missing Buffer organization. Reload your Buffer accounts in Settings.', session });
      return json(200, { ...(await createPost(cred.token, b)), session });
    }
    return json(404, { error: 'Unknown action.', session });
  } catch (e) {
    return json(e.status || 502, { error: e.message || 'Buffer request failed.', code: e.code, session });
  }
};
