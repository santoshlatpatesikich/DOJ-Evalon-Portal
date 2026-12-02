import { config } from '../config.js';

function assertElavonCredentials() {
  const { merchantId, userId, pin } = config.elavon;
  if (!merchantId || !userId || !pin) {
    const err = new Error(
      'Missing Elavon credentials. Set ELAVON_MERCHANT_ID, ELAVON_USER_ID, and ELAVON_PIN in .env'
    );
    err.status = 500;
    throw err;
  }
}

/**
 * Request a one-time Converge Lightbox session token (valid ~15 minutes).
 * Server-side only — never expose merchant PIN to the browser.
 */
export async function createSessionToken({
  amount,
  firstName,
  lastName,
  email,
  invoiceNumber,
  description,
} = {}) {
  assertElavonCredentials();

  const sslAmount = Number(amount || config.elavon.defaultAmount).toFixed(2);
  const body = new URLSearchParams({
    ssl_merchant_id: config.elavon.merchantId,
    ssl_user_id: config.elavon.userId,
    ssl_pin: config.elavon.pin,
    ssl_transaction_type: 'ccsale',
    ssl_amount: sslAmount,
  });

  if (firstName) body.set('ssl_first_name', firstName);
  if (lastName) body.set('ssl_last_name', lastName);
  if (email) body.set('ssl_email', String(email).slice(0, 100));
  if (invoiceNumber) body.set('ssl_invoice_number', String(invoiceNumber).slice(0, 25));
  if (description) body.set('ssl_description', String(description).slice(0, 255));

  const response = await fetch(config.elavon.tokenUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'text/plain',
    },
    body,
  });

  const text = (await response.text()).trim();

  if (!response.ok) {
    const err = new Error(`Elavon token request failed (${response.status}): ${text}`);
    err.status = 502;
    throw err;
  }

  // Converge returns either a bare token string or an error message.
  const looksLikeToken = /^[A-Za-z0-9+/=._-]{20,}$/.test(text);
  if (!text || !looksLikeToken) {
    const err = new Error(`Elavon rejected session token request: ${text || 'empty response'}`);
    err.status = 502;
    throw err;
  }

  return {
    token: text,
    amount: sslAmount,
    scriptUrl: config.elavon.scriptUrl,
    environment: config.elavon.isDemo ? 'demo' : 'live',
  };
}
