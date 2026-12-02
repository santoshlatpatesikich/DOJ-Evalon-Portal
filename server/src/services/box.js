import fs from 'fs';
import path from 'path';
import BoxSDK from 'box-node-sdk';
import { config } from '../config.js';

let cachedClient = null;
let cachedCcgToken = null;
let cachedCcgTokenExpiresAt = 0;

function getBoxClient() {
  if (cachedClient) return cachedClient;

  if (config.box.accessToken) {
    const sdk = new BoxSDK({
      clientID: config.box.clientId || 'unused',
      clientSecret: config.box.clientSecret || 'unused',
    });
    cachedClient = sdk.getBasicClient(config.box.accessToken);
    return cachedClient;
  }

  if (
    config.box.clientId &&
    config.box.clientSecret &&
    config.box.enterpriseId &&
    config.box.jwtKeyId &&
    config.box.privateKeyPath
  ) {
    const privateKey = fs.readFileSync(config.box.privateKeyPath, 'utf8');
    const sdk = BoxSDK.getPreconfiguredInstance({
      boxAppSettings: {
        clientID: config.box.clientId,
        clientSecret: config.box.clientSecret,
        appAuth: {
          publicKeyID: config.box.jwtKeyId,
          privateKey,
          passphrase: config.box.privateKeyPassphrase || null,
        },
      },
      enterpriseID: config.box.enterpriseId,
    });
    cachedClient = sdk.getAppAuthClient('enterprise', config.box.enterpriseId);
    return cachedClient;
  }

  return null;
}

function boxNotReady() {
  if (!config.box.enabled) {
    return { skipped: true, reason: 'BOX_ENABLED=false' };
  }

  const hasToken = Boolean(config.box.accessToken);
  const hasCcg =
    config.box.clientId &&
    config.box.clientSecret &&
    (config.box.userId || config.box.enterpriseId);
  const hasJwt =
    config.box.clientId &&
    config.box.clientSecret &&
    config.box.enterpriseId &&
    config.box.jwtKeyId &&
    config.box.privateKeyPath;

  if (!hasToken && !hasCcg && !hasJwt) {
    return {
      skipped: true,
      reason:
        'Box credentials missing. Set BOX_ACCESS_TOKEN, or CCG (BOX_CLIENT_ID, BOX_CLIENT_SECRET, BOX_USER_ID), or JWT fields.',
    };
  }
  return null;
}

/**
 * Client Credentials Grant (CCG) — preferred when client id/secret + user id are set.
 */
async function fetchCcgAccessToken() {
  const now = Date.now();
  if (cachedCcgToken && now < cachedCcgTokenExpiresAt - 60_000) {
    return cachedCcgToken;
  }

  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: config.box.clientId,
    client_secret: config.box.clientSecret,
  });

  if (config.box.userId) {
    body.set('box_subject_type', 'user');
    body.set('box_subject_id', config.box.userId);
  } else {
    body.set('box_subject_type', 'enterprise');
    body.set('box_subject_id', config.box.enterpriseId);
  }

  const response = await fetch('https://api.box.com/oauth2/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    throw new Error(
      data.error_description ||
        data.error ||
        `Box CCG token failed (${response.status})`
    );
  }

  cachedCcgToken = data.access_token;
  cachedCcgTokenExpiresAt = now + Number(data.expires_in || 3600) * 1000;
  return cachedCcgToken;
}

async function resolveAccessToken() {
  if (config.box.accessToken) return config.box.accessToken;

  if (config.box.clientId && config.box.clientSecret && (config.box.userId || config.box.enterpriseId)) {
    // Prefer CCG when user/enterprise subject is available (no JWT key required).
    if (!config.box.jwtKeyId || config.box.userId) {
      return fetchCcgAccessToken();
    }
  }

  const client = getBoxClient();
  if (!client?._session?.getAccessToken) {
    if (config.box.clientId && config.box.clientSecret) {
      return fetchCcgAccessToken();
    }
    throw new Error('Unable to resolve Box access token');
  }

  const token = await client._session.getAccessToken();
  if (typeof token === 'string') return token;
  if (token?.accessToken) return token.accessToken;
  throw new Error('Box session did not return an access token');
}

function toBoxDate(value) {
  if (!value) return null;
  const raw = String(value).trim();
  if (!raw) return null;
  // HTML date input → YYYY-MM-DD; Box date fields need RFC3339.
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return `${raw}T00:00:00.000Z`;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

function metadataEndpoint(fileId) {
  const scope = config.box.metadataScope || 'enterprise';
  const template = config.box.metadataTemplate || 'hsrFiling';
  return `https://api.box.com/2.0/files/${fileId}/metadata/${scope}/${template}`;
}

/**
 * Build metadata for Box enterprise template `hsrFiling`.
 * Keys/types must match the Box schema (not free-form global/properties).
 * Transaction / payment IDs always come from Elavon — never from the UI.
 */
export function buildMergeAttributes({ form = {}, elavonTxnId, amount, status }) {
  const paid =
    String(status || '').toLowerCase() === 'approved' ||
    String(status || '').toLowerCase() === 'success';

  const usd = Number(amount);
  const raw = {
    transactionNumber: elavonTxnId,
    paymentId: elavonTxnId,
    filingName: form.filingName || '',
    entityName: form.firstName || form.filingName || '',
    submissionDate: toBoxDate(form.submissionDate),
    dateSubmittingToCalifornia: toBoxDate(form.dateSubmittingToCalifornia),
    cityName: form.cityName || '',
    jointVenture: form.jointVenture || '',
    filedBy: form.filedBy || '',
    personFiling: form.personFiling || '',
    subjectToNonUsFilingRequirements: form.subjectToNonUsFiling || '',
    filingType: 'HSR',
    filingStatus: paid ? 'Submitted' : 'Pending Payment',
    paymentRequired: 'Yes',
    paymentStatus: paid ? 'Paid' : 'Failed',
    paymentDate: paid ? new Date().toISOString() : null,
    usdAmount: Number.isFinite(usd) ? usd : null,
    // hsrFiling has no Email field — keep contact on the instance.
    notes: form.email ? `Email: ${form.email}` : '',
    annotation1: form.email || '',
  };

  const out = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value == null || value === '') continue;
    out[key] = value;
  }
  return out;
}

async function getFileMetadataInstance(fileId) {
  const accessToken = await resolveAccessToken();
  const response = await fetch(metadataEndpoint(fileId), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (response.status === 404) return null;
  const text = await response.text();
  if (!response.ok) {
    throw new Error(text || `Box metadata get failed (${response.status})`);
  }
  return text ? JSON.parse(text) : {};
}

async function listFileMetadata(fileId) {
  const accessToken = await resolveAccessToken();
  const response = await fetch(`https://api.box.com/2.0/files/${fileId}/metadata`, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const text = await response.text();
  if (!response.ok) return { entries: [] };
  try {
    return text ? JSON.parse(text) : { entries: [] };
  } catch {
    return { entries: [] };
  }
}

/**
 * Create or update enterprise/hsrFiling metadata from UI form values.
 * Folder cascade often pre-creates an empty instance → POST 409 → PUT patch.
 */
async function applyFileMetadata(fileId, metadata) {
  const accessToken = await resolveAccessToken();
  const url = metadataEndpoint(fileId);

  const existing = await getFileMetadataInstance(fileId);

  if (!existing) {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(metadata),
    });
    const text = await response.text();
    let data = {};
    try {
      data = text ? JSON.parse(text) : {};
    } catch {
      data = { raw: text };
    }

    if (response.status === 409) {
      // Race with folder cascade — fall through to update.
    } else if (!response.ok) {
      throw new Error(
        data?.message || data?.raw || text || `Box metadata failed (${response.status})`
      );
    } else {
      return data;
    }
  }

  const current = existing || (await getFileMetadataInstance(fileId)) || {};
  const ops = Object.entries(metadata).map(([pathKey, value]) => ({
    op: Object.prototype.hasOwnProperty.call(current, pathKey) ? 'replace' : 'add',
    path: `/${pathKey}`,
    value,
  }));

  const patch = await fetch(url, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json-patch+json',
    },
    body: JSON.stringify(ops),
  });
  const patchText = await patch.text();
  if (!patch.ok) {
    throw new Error(patchText || `Box metadata update failed (${patch.status})`);
  }
  return JSON.parse(patchText || '{}');
}

/**
 * Box Extract often overwrites hsrFiling with PDF defaults a few seconds after upload.
 * Re-apply UI form values in the background so the HTTP response stays fast.
 */
function scheduleMetadataReapplyAfterExtract(fileId, metadata, { timeoutMs = 30000 } = {}) {
  setTimeout(() => {
    (async () => {
      const started = Date.now();
      while (Date.now() - started < timeoutMs) {
        const all = await listFileMetadata(fileId);
        const extract = (all.entries || []).find(
          (e) => e?.$template === 'boxExtractExecutionLog' || e?.extractionStatus
        );
        if (extract?.extractionStatus === 'COMPLETE' || extract?.extractionStatus === 'FAILED') {
          break;
        }
        await new Promise((r) => setTimeout(r, 2000));
      }
      // Final write so form values win over Extract/cascade defaults.
      await applyFileMetadata(fileId, metadata);
    })().catch((err) => {
      console.error('Box metadata re-apply after extract failed:', err?.message || err);
    });
  }, 0);
}

/**
 * POST https://upload.box.com/api/2.0/files/content
 * multipart: attributes (name + parent) + file
 */
export async function uploadViaFilesContent({
  filename,
  content,
  contentType = 'application/octet-stream',
}) {
  const notReady = boxNotReady();
  if (notReady) return notReady;

  const accessToken = await resolveAccessToken();
  const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content);

  const attributes = {
    name: filename,
    parent: { id: String(config.box.folderId || '0') },
  };

  const form = new FormData();
  form.append('attributes', JSON.stringify(attributes));
  form.append('file', new Blob([buffer], { type: contentType }), filename);

  const response = await fetch('https://upload.box.com/api/2.0/files/content', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
    body: form,
  });

  const text = await response.text();
  let data = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = { raw: text };
  }

  if (!response.ok) {
    const message =
      data?.message ||
      data?.error_description ||
      data?.raw ||
      text ||
      `Box upload failed (${response.status})`;
    throw new Error(message);
  }

  const file = data?.entries?.[0] || data;
  return {
    skipped: false,
    fileId: file?.id,
    fileName: file?.name || filename,
    folderId: config.box.folderId,
    api: '2.0/files/content',
  };
}

/**
 * Success path for Box:
 * ONE PDF upload via /2.0/files/content
 * Form fields written to enterprise/hsrFiling metadata (not a second JSON file)
 */
export async function uploadIntakeMergeToBox({
  form,
  elavonTxnId,
  amount,
  status,
  hsrFile,
}) {
  const notReady = boxNotReady();
  if (notReady) return { skipped: true, reason: notReady.reason, files: [] };

  if (!elavonTxnId) {
    return {
      skipped: true,
      reason: 'Missing Elavon transaction id — cannot build Box merge key',
      files: [],
    };
  }

  if (!hsrFile?.buffer) {
    return {
      skipped: true,
      reason: 'Missing HSR PDF — nothing to upload to Box',
      files: [],
    };
  }

  const mergeKey = String(elavonTxnId).replace(/[^a-zA-Z0-9._-]+/g, '_');
  const mergeAttributes = buildMergeAttributes({ form, elavonTxnId, amount, status });

  const ext = path.extname(hsrFile.originalname || '').toLowerCase() || '.pdf';
  const base = String(path.basename(hsrFile.originalname || 'hsr-form', ext))
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .slice(0, 60);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const pdfFilename = `${mergeKey}_${stamp}_${base}${ext}`;

  const pdfUpload = await uploadViaFilesContent({
    filename: pdfFilename,
    content: hsrFile.buffer,
    contentType: hsrFile.mimetype || 'application/pdf',
  });

  let metadataResult = null;
  if (pdfUpload?.fileId) {
    // Fast path: write form metadata immediately, then return to the client.
    metadataResult = await applyFileMetadata(pdfUpload.fileId, mergeAttributes);
    // Background: Box Extract may overwrite ~10s later — re-apply form values after that.
    scheduleMetadataReapplyAfterExtract(pdfUpload.fileId, mergeAttributes);
  }

  return {
    skipped: false,
    mergeKey: elavonTxnId,
    attributes: mergeAttributes,
    metadata: metadataResult,
    files: [
      {
        filename: pdfFilename,
        box: {
          ...pdfUpload,
          metadataApplied: Boolean(metadataResult),
          metadataTemplate: `${config.box.metadataScope}/${config.box.metadataTemplate}`,
        },
        role: 'file',
      },
    ],
  };
}

/**
 * Upload a Buffer (or string) to Box under the configured folder.
 */
export async function uploadBufferToBox(filename, content) {
  return uploadViaFilesContent({
    filename,
    content,
    contentType: filename.endsWith('.json') ? 'application/json' : 'application/octet-stream',
  });
}

/**
 * Upload a transaction JSON file to Box.
 */
export async function uploadTransactionToBox(filename, payload) {
  return uploadBufferToBox(filename, Buffer.from(JSON.stringify(payload, null, 2), 'utf8'));
}
