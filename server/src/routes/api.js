import { Router } from 'express';
import multer from 'multer';
import { config } from '../config.js';
import { createSessionToken } from '../services/elavon.js';
import { archiveIntake } from '../services/transactions.js';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
  fileFilter(_req, file, cb) {
    const ok =
      file.mimetype === 'application/pdf' ||
      file.originalname?.toLowerCase().endsWith('.pdf');
    if (!ok) {
      const err = new Error('Only PDF files are accepted for the HSR form.');
      err.status = 400;
      return cb(err);
    }
    cb(null, true);
  },
});

let cachedOutboundIp = null;
let cachedOutboundIpAt = 0;

async function getServerOutboundIp() {
  const now = Date.now();
  if (cachedOutboundIp && now - cachedOutboundIpAt < 5 * 60 * 1000) {
    return cachedOutboundIp;
  }

  try {
    const response = await fetch('https://api.ipify.org?format=json');
    if (!response.ok) return cachedOutboundIp;
    const data = await response.json();
    cachedOutboundIp = data.ip;
    cachedOutboundIpAt = now;
    return cachedOutboundIp;
  } catch {
    return cachedOutboundIp;
  }
}

function parseJsonField(value, fallback = {}) {
  if (value == null || value === '') return fallback;
  if (typeof value === 'object') return value;
  try {
    return JSON.parse(value);
  } catch {
    return fallback;
  }
}

/**
 * GET /api/ip
 * Returns the API server's public outbound IP — give this to Elavon
 * if they need to whitelist your static IP for Converge API access.
 */
router.get('/ip', async (_req, res) => {
  const outboundIp = await getServerOutboundIp();
  res.json({
    outboundIp: outboundIp || null,
    note:
      'Provide this public IP to Elavon/Converge for API allowlisting. Use a host with a static egress IP in production (AWS Elastic IP, Render Static Outbound IPs, etc.).',
    environment: config.elavon.isDemo ? 'demo' : 'live',
  });
});

/**
 * GET /api/payment/config
 * Public Lightbox script URL + default amount (no secrets).
 */
router.get('/payment/config', (_req, res) => {
  res.json({
    scriptUrl: config.elavon.scriptUrl,
    environment: config.elavon.isDemo ? 'demo' : 'live',
    defaultAmount: config.elavon.defaultAmount,
  });
});

/**
 * POST /api/payment/token
 * Creates a Converge session token for PayWithConverge.open(...)
 */
router.post('/payment/token', async (req, res, next) => {
  try {
    const { amount, firstName, lastName, email, invoiceNumber, description } = req.body || {};
    const session = await createSessionToken({
      amount,
      firstName,
      lastName,
      email,
      invoiceNumber,
      description,
    });

    res.json({
      ok: true,
      ssl_txn_auth_token: session.token,
      amount: session.amount,
      scriptUrl: session.scriptUrl,
      environment: session.environment,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/payment/complete
 * Multipart: intake form + optional HSR PDF + payment result.
 *
 * Success → upload payment JSON, form JSON, and HSR PDF to Box
 * Failure → upload one failure JSON with all details
 */
router.post('/payment/complete', upload.single('hsrForm'), async (req, res, next) => {
  try {
    const body = req.body || {};
    const form = parseJsonField(body.form);
    const payment = parseJsonField(body.payment, body);
    const status = body.status || payment.ssl_result_message || 'unknown';
    const amount = body.amount || payment.ssl_amount || config.elavon.defaultAmount;
    const outcome =
      body.outcome ||
      (String(status).toLowerCase() === 'approved' || payment.ssl_result === '0'
        ? 'success'
        : 'failure');
    const outboundIp = await getServerOutboundIp();

    const archived = await archiveIntake({
      outcome,
      form,
      payment,
      amount,
      status,
      serverOutboundIp: outboundIp,
      hsrFile: req.file || null,
      error: body.error || payment.error || null,
      meta: {
        source: 'elavon-lightbox-intake',
        userAgent: req.headers['user-agent'] || null,
        referer: req.headers.referer || null,
      },
    });

    res.json({
      ok: true,
      outcome: archived.outcome,
      transactionId: archived.id,
      elavonTxnId: archived.elavonTxnId,
      boxMergeKey: archived.boxMergeKey || archived.elavonTxnId,
      boxAttributes: archived.boxAttributes || null,
      serverOutboundIp: outboundIp,
      files: archived.files.map((f) => ({
        filename: f.filename,
        role: f.role || null,
        box: f.box,
      })),
    });
  } catch (error) {
    next(error);
  }
});

export default router;
