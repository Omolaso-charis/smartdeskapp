// SmartDesk -> Buffer bridge. Runs on Netlify so the Buffer API key never reaches the browser.
// GET  /.netlify/functions/buffer?action=status    -> { configured, passRequired }
// GET  /.netlify/functions/buffer?action=channels  -> { channels: [...] }
// POST /.netlify/functions/buffer  { channelId, orgId, service, text, mode, dueAt?, image? } -> { id, dueAt }
//   mode: "now" | "queue" | "schedule" | "draft"; image: a data:image/... URL (optional)

const API = 'https://api.buffer.com';
const UPLOAD = 'https://uploads.buffer.com/uploads';
const MODES = { now: 'shareNow', queue: 'addToQueue', schedule: 'customScheduled', draft: 'addToQueue' };

// Accept the usual names, so the key works whatever it was called in Netlify.
function apiKey() {
  const env = process.env;
  const named = env.BUFFER_API_KEY || env.BUFFER_ACCESS_TOKEN || env.BUFFER_TOKEN || env.BUFFER_KEY;
  if (named) return named.trim();
  const k = Object.keys(env).find(n => /^BUFFER/i.test(n) && /KEY|TOKEN/i.test(n));
  return k ? String(env[k]).trim() : '';
}

const json = (status, body) => new Response(JSON.stringify(body), {
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
});

async function gql(query, variables) {
  const r = await fetch(API, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey()}` },
    body: JSON.stringify({ query, variables })
  });
  const raw = await r.text();
  let j;
  try { j = JSON.parse(raw); } catch { throw new Error(`Buffer replied ${r.status}`); }
  if (j.errors && j.errors.length) throw new Error(j.errors.map(e => e.message).join('; '));
  if (!r.ok) throw new Error(`Buffer replied ${r.status}`);
  return j.data;
}

async function listChannels() {
  const d = await gql('query { account { organizations { id name } } }');
  const orgs = (d.account && d.account.organizations) || [];
  const out = [];
  for (const o of orgs) {
    const c = await gql(
      `query($id: OrganizationId!) { channels(input: { organizationId: $id }) {
         id name displayName service type descriptor isDisconnected isLocked organizationId } }`,
      { id: o.id }
    );
    for (const ch of c.channels || []) out.push({ ...ch, orgName: o.name });
  }
  return out;
}

const b64 = s => Buffer.from(String(s), 'utf8').toString('base64');

async function uploadImage(dataUrl, orgId) {
  const m = /^data:(image\/(jpeg|jpg|png|webp));base64,(.+)$/i.exec(dataUrl || '');
  if (!m) throw new Error('The photo is not in a format Buffer accepts.');
  const ext = m[2].toLowerCase() === 'jpeg' ? 'jpg' : m[2].toLowerCase();
  const bytes = Buffer.from(m[3], 'base64');
  const r = await fetch(UPLOAD, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey()}`,
      'tus-resumable': '1.0.0',
      'content-type': 'application/offset+octet-stream',
      'upload-length': String(bytes.length),
      'upload-metadata': `filename ${b64('smartdesk.' + ext)},organizationId ${b64(orgId)}`
    },
    body: bytes
  });
  const raw = await r.text();
  if (r.status === 403) throw new Error('Your Buffer API key cannot upload photos. Make a new key with the assets:write scope.');
  let a;
  try { a = JSON.parse(raw); } catch { a = null; }
  if (!r.ok || !a || !a.id) throw new Error((a && (a.message || a.error)) || `Photo upload failed (${r.status})`);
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

async function createPost(b) {
  const mode = MODES[b.mode] || 'addToQueue';
  const input = {
    channelId: b.channelId,
    text: String(b.text || ''),
    schedulingType: 'automatic',
    mode,
    assets: []
  };
  if (mode === 'customScheduled') input.dueAt = b.dueAt;
  if (b.mode === 'draft') input.saveToDraft = true;
  const meta = metadataFor(b.service);
  if (meta) input.metadata = meta;
  if (b.image) input.assets = [{ image: { id: await uploadImage(b.image, b.orgId) } }];

  let d = await gql(CREATE, { input });
  let res = d.createPost;
  // Instagram personal profiles only allow reminder (notification) publishing.
  if (res && res.message && b.service === 'instagram' && /schedulingType|notification/i.test(res.message)) {
    d = await gql(CREATE, { input: { ...input, schedulingType: 'notification' } });
    res = d.createPost;
    if (res && res.post) res.post.reminder = true;
  }
  if (!res || !res.post) throw new Error((res && res.message) || 'Buffer did not create the post.');
  return res.post;
}

export default async (req) => {
  const pass = (process.env.SMARTDESK_PASSCODE || '').trim();
  const url = new URL(req.url);
  const action = url.searchParams.get('action') || (req.method === 'POST' ? 'post' : 'status');

  if (action === 'status') return json(200, { configured: !!apiKey(), passRequired: !!pass });
  if (!apiKey()) return json(500, { error: 'No Buffer API key found on Netlify. Add BUFFER_API_KEY in Site configuration, Environment variables, then redeploy.' });
  if (pass && (req.headers.get('x-smartdesk-pass') || '').trim() !== pass) return json(401, { error: 'Wrong or missing passcode.' });

  try {
    if (action === 'channels' && req.method === 'GET') return json(200, { channels: await listChannels() });
    if (action === 'post' && req.method === 'POST') {
      let b;
      try { b = await req.json(); } catch { return json(400, { error: 'Bad request.' }); }
      if (!b || !b.channelId) return json(400, { error: 'Pick a Buffer account to post to.' });
      if (!String(b.text || '').trim() && !b.image) return json(400, { error: 'The post is empty.' });
      if (b.mode === 'schedule' && !(b.dueAt && !isNaN(Date.parse(b.dueAt)))) return json(400, { error: 'The publish time is not valid.' });
      if (b.image && !b.orgId) return json(400, { error: 'Missing Buffer organization. Reload your Buffer accounts in Settings.' });
      return json(200, await createPost(b));
    }
    return json(404, { error: 'Unknown action.' });
  } catch (e) {
    return json(502, { error: e.message || 'Buffer request failed.' });
  }
};
