import fs from 'fs/promises';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { config } from '../config.js';
import { uploadBufferToBox, uploadIntakeMergeToBox } from './box.js';

async function ensureTransactionsDir() {
  await fs.mkdir(config.transactionsDir, { recursive: true });
}

async function writeLocal(filename, content) {
  const localPath = path.join(config.transactionsDir, filename);
  const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content);
  await fs.writeFile(localPath, buffer);
  return localPath;
}

async function saveAndUpload(filename, content) {
  const localPath = await writeLocal(filename, content);
  let box;
  try {
    box = await uploadBufferToBox(filename, content);
  } catch (error) {
    box = {
      skipped: false,
      error: error.message || String(error),
    };
  }
  return { filename, localPath, box };
}

/**
 * Archive an intake submission.
 *
 * Success → one HSR PDF to Box via /2.0/files/content
 *           form fields attached as Box metadata on that file
 * Failure → one failure JSON only
 */
export async function archiveIntake({
  outcome,
  form,
  payment,
  amount,
  status,
  serverOutboundIp,
  hsrFile,
  meta,
  error,
}) {
  await ensureTransactionsDir();

  const id = uuidv4();
  const timestamp = new Date().toISOString();
  const stamp = timestamp.replace(/[:.]/g, '-');
  const prefix = `txn_${stamp}_${id.slice(0, 8)}`;
  const isSuccess = outcome === 'success' || status === 'approved';
  const elavonTxnId = payment?.ssl_txn_id || null;

  // Never trust UI for Box transaction id — always Elavon payment id.
  const formForBox = {
    ...(form || {}),
    transactionNumber: elavonTxnId,
    elavonTxnUniqueId: elavonTxnId,
  };

  if (!isSuccess) {
    const failurePayload = {
      id,
      timestamp,
      outcome: 'failure',
      status: status || 'failed',
      serverOutboundIp: serverOutboundIp || null,
      amount: amount || null,
      error: error || null,
      elavonTransactionId: elavonTxnId,
      form: formForBox,
      payment: payment || {},
      hsrFile: hsrFile
        ? {
            originalName: hsrFile.originalname,
            size: hsrFile.size,
            mimeType: hsrFile.mimetype,
            included: false,
            note: 'HSR PDF is not uploaded on failure — details only.',
          }
        : null,
      meta: meta || {},
    };

    const content = Buffer.from(JSON.stringify(failurePayload, null, 2), 'utf8');
    const saved = await saveAndUpload(`${prefix}_failure.json`, content);

    return {
      id,
      outcome: 'failure',
      files: [saved],
      elavonTxnId,
    };
  }

  // Local payment audit copy only (not uploaded to Box)
  const paymentDoc = {
    id,
    timestamp,
    type: 'elavon-payment',
    serverOutboundIp: serverOutboundIp || null,
    amount,
    status,
    elavonTransactionId: elavonTxnId,
    payment: payment || {},
    meta: meta || {},
  };

  const localPayment = await writeLocal(
    `${prefix}_payment.json`,
    Buffer.from(JSON.stringify(paymentDoc, null, 2), 'utf8')
  );

  let boxMerge;
  try {
    boxMerge = await uploadIntakeMergeToBox({
      form: formForBox,
      elavonTxnId,
      amount,
      status,
      hsrFile,
    });
  } catch (err) {
    boxMerge = {
      skipped: false,
      error: err.message || String(err),
      files: [],
    };
  }

  const files = [
    {
      filename: `${prefix}_payment.json`,
      localPath: localPayment,
      box: { skipped: true, reason: 'payment kept local only' },
    },
  ];

  if (boxMerge?.files?.length) {
    for (const item of boxMerge.files) {
      if (item.role === 'file' && hsrFile?.buffer) {
        await writeLocal(item.filename, hsrFile.buffer);
      }
      files.push({
        filename: item.filename,
        box: item.box,
        role: item.role,
        metadata: boxMerge.attributes || null,
      });
    }
  } else if (boxMerge?.skipped || boxMerge?.error) {
    files.push({
      filename: 'box-upload',
      box: boxMerge,
    });
  }

  return {
    id,
    outcome: 'success',
    files,
    elavonTxnId,
    boxMergeKey: boxMerge?.mergeKey || elavonTxnId,
    boxAttributes: boxMerge?.attributes || null,
  };
}
