import { useEffect, useMemo, useRef, useState } from 'react';
import './App.css';

const API_BASE = import.meta.env.VITE_API_BASE || '';

const YES_NO = ['Yes', 'No', 'TBD'];
const FILED_BY = [
  'Acquiring Party',
  'Acquired Party',
  'Joint Filing',
  'Agent Filing on Behalf',
  'Federal Agency',
  'State Agency',
];
const PERSON_FILING = [
  'Corporation',
  'Limited Liability Company (LLC)',
  'Partnership',
  'Unincorporated Entity',
  'Individual',
  'Government Entity',
];

const EMPTY_FORM = {
  filingName: '',
  dateSubmittingToCalifornia: '',
  cityName: '',
  jointVenture: '',
  filedBy: '',
  personFiling: '',
  subjectToNonUsFiling: '',
  submissionDate: '',
  amount: '1.00',
  firstName: '',
  email: '',
};

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${src}"]`);
    if (existing) {
      if (window.PayWithConverge) resolve();
      else existing.addEventListener('load', () => resolve());
      return;
    }

    const script = document.createElement('script');
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load Converge script: ${src}`));
    document.body.appendChild(script);
  });
}

async function api(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    headers: {
      ...(options.body instanceof FormData
        ? {}
        : { 'Content-Type': 'application/json' }),
      ...(options.headers || {}),
    },
    ...options,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) {
    throw new Error(data.error || `Request failed (${response.status})`);
  }
  return data;
}

function validateForm(form, hsrFile) {
  const required = [
    ['filingName', 'Filing Name'],
    ['dateSubmittingToCalifornia', 'Date Submitting to California'],
    ['cityName', 'City Name'],
    ['jointVenture', 'Joint Venture'],
    ['filedBy', 'Filed By'],
    ['personFiling', 'Person Filing'],
    ['subjectToNonUsFiling', 'Subject to Non US Filing Requirements'],
    ['submissionDate', 'Submission Date'],
    ['amount', 'Amount'],
    ['email', 'Email'],
  ];

  for (const [key, label] of required) {
    if (!String(form[key] || '').trim()) return `${label} is required.`;
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(form.email || '').trim())) {
    return 'Enter a valid email address.';
  }
  if (!hsrFile) return 'Please upload the completed HSR form (PDF).';
  if (!hsrFile.name.toLowerCase().endsWith('.pdf')) return 'HSR form must be a PDF.';
  if (Number(form.amount) <= 0) return 'Amount must be greater than zero.';
  return null;
}

function boxFileNames(detail) {
  return (detail?.files || [])
    .filter((f) => f?.filename && f.role === 'file')
    .map((f) => ({
      name: f.filename,
      uploaded: Boolean(f.box?.fileId),
      fileId: f.box?.fileId || null,
      metadataApplied: Boolean(f.box?.metadataApplied || f.metadata),
      error: f.box?.error || (f.box?.skipped ? f.box.reason : null),
    }));
}

export default function App() {
  const [form, setForm] = useState(EMPTY_FORM);
  const [hsrFile, setHsrFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [status, setStatus] = useState(null);
  const [config, setConfig] = useState(null);
  const [serverIp, setServerIp] = useState(null);
  const [defaultAmount, setDefaultAmount] = useState('10.00');
  const [dragOver, setDragOver] = useState(false);
  const fileInputRef = useRef(null);
  const hsrFileRef = useRef(null);

  const locked = busy || submitted;

  useEffect(() => {
    Promise.all([
      api('/api/payment/config'),
      api('/api/ip').catch(() => null),
    ])
      .then(([paymentConfig, ipInfo]) => {
        setConfig(paymentConfig);
        if (paymentConfig?.defaultAmount) {
          setDefaultAmount(paymentConfig.defaultAmount);
          setForm((prev) => ({ ...prev, amount: paymentConfig.defaultAmount }));
        }
        if (ipInfo?.outboundIp) setServerIp(ipInfo.outboundIp);
      })
      .catch((error) => {
        setStatus({ type: 'error', message: error.message });
      });
  }, []);

  const amountLabel = useMemo(
    () => `Pay $${Number(form.amount || 0).toFixed(2)}`,
    [form.amount]
  );

  function updateField(key, value) {
    if (locked) return;
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  function acceptFile(file) {
    if (locked || !file) return;
    if (!file.name.toLowerCase().endsWith('.pdf')) {
      setStatus({ type: 'error', message: 'Only PDF files are accepted.' });
      return;
    }
    setHsrFile(file);
    hsrFileRef.current = file;
    setStatus(null);
  }

  function startAnother() {
    setForm({ ...EMPTY_FORM, amount: defaultAmount });
    setHsrFile(null);
    hsrFileRef.current = null;
    setSubmitted(false);
    setBusy(false);
    setStatus(null);
    setDragOver(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function saveResult({ outcome, status: payStatus, payment, error, sessionAmount, formSnapshot }) {
    const file = hsrFileRef.current;
    const formData = formSnapshot || form;
    const body = new FormData();
    body.append('outcome', outcome);
    body.append('status', payStatus);
    body.append('amount', sessionAmount || formData.amount);
    body.append(
      'form',
      JSON.stringify({
        filingName: formData.filingName,
        dateSubmittingToCalifornia: formData.dateSubmittingToCalifornia,
        cityName: formData.cityName,
        jointVenture: formData.jointVenture,
        filedBy: formData.filedBy,
        personFiling: formData.personFiling,
        subjectToNonUsFiling: formData.subjectToNonUsFiling,
        submissionDate: formData.submissionDate,
        firstName: formData.firstName || undefined,
        email: formData.email,
      })
    );
    body.append('payment', JSON.stringify(payment || {}));
    if (error) body.append('error', typeof error === 'string' ? error : JSON.stringify(error));
    if (file) body.append('hsrForm', file, file.name);

    return api('/api/payment/complete', { method: 'POST', body });
  }

  async function handlePay(event) {
    event.preventDefault();
    if (submitted) return;

    const validationError = validateForm(form, hsrFile);
    if (validationError) {
      setStatus({ type: 'error', message: validationError });
      return;
    }

    setBusy(true);
    setStatus({ type: 'info', message: 'Opening Elavon Lightbox…' });
    const formSnapshot = { ...form };

    try {
      const session = await api('/api/payment/token', {
        method: 'POST',
        body: JSON.stringify({
          amount: formSnapshot.amount,
          firstName: formSnapshot.firstName || undefined,
          email: formSnapshot.email || undefined,
          invoiceNumber: String(formSnapshot.filingName || '').slice(0, 25) || undefined,
          description: `HSR filing: ${formSnapshot.filingName}`,
        }),
      });

      await loadScript(session.scriptUrl);

      if (!window.PayWithConverge?.open) {
        throw new Error(
          'PayWithConverge library did not load. Check HTTPS and allowed referrer domains in Converge.'
        );
      }

      const callback = {
        onError(error) {
          const message = typeof error === 'string' ? error : error?.error || 'Payment error';
          saveResult({
            outcome: 'failure',
            status: 'error',
            payment: { error: message },
            error: message,
            sessionAmount: session.amount,
            formSnapshot,
          })
            .then((saved) => {
              setStatus({
                type: 'error',
                message: `${message}. Failure details saved.`,
                detail: saved,
              });
            })
            .catch(() => setStatus({ type: 'error', message }))
            .finally(() => setBusy(false));
        },
        onCancelled() {
          setStatus({ type: 'info', message: 'Payment cancelled. Nothing was uploaded.' });
          setBusy(false);
        },
        onDeclined(response) {
          saveResult({
            outcome: 'failure',
            status: 'declined',
            payment: response,
            error: response.ssl_result_message || 'Card declined',
            sessionAmount: session.amount,
            formSnapshot,
          })
            .then((saved) => {
              setStatus({
                type: 'error',
                message: `Declined: ${response.ssl_result_message || 'Card declined'}. Failure file created.`,
                detail: saved,
              });
            })
            .catch((err) => setStatus({ type: 'error', message: err.message }))
            .finally(() => setBusy(false));
        },
        onApproval(response) {
          setStatus({
            type: 'info',
            message: 'Payment approved. Saving file to Box…',
          });
          saveResult({
            outcome: 'success',
            status: 'approved',
            payment: response,
            sessionAmount: session.amount,
            formSnapshot,
          })
            .then((saved) => {
              setSubmitted(true);
              setStatus({
                type: 'success',
                message: 'Submission successful. Your payment and files were saved.',
                detail: saved,
                elavonTxnId: response.ssl_txn_id || saved.elavonTxnId,
              });
            })
            .catch((err) => setStatus({ type: 'error', message: err.message }))
            .finally(() => setBusy(false));
        },
      };

      window.PayWithConverge.open({ ssl_txn_auth_token: session.ssl_txn_auth_token }, callback);
    } catch (error) {
      setStatus({ type: 'error', message: error.message });
      setBusy(false);
    }
  }

  const savedFiles = boxFileNames(status?.detail);
  const txnId = status?.elavonTxnId || status?.detail?.elavonTxnId;

  return (
    <div className="page">
      <div className="form-card">
        <div className="form-banner" aria-hidden="true" />
        <header className="brand">
          <img
            className="brand-logo"
            src="/doj-logo.png"
            alt="Office of the Attorney General — California Department of Justice"
            width={88}
            height={88}
          />
          <h1>HSR Submission Form</h1>
          <p className="lede">Submit your completed HSR for review below</p>
        </header>

      <form className={`checkout ${submitted ? 'is-readonly' : ''}`} onSubmit={handlePay}>
        <div
          className={`dropzone ${dragOver ? 'is-active' : ''} ${hsrFile ? 'has-file' : ''}`}
          onDragOver={(e) => {
            if (locked) return;
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={(e) => {
            if (locked) return;
            e.preventDefault();
            setDragOver(false);
            acceptFile(e.dataTransfer.files?.[0]);
          }}
        >
          <p className="field-label">
            <span className="req">*</span> Upload Completed HSR Form
          </p>
          <p className="hint">Add the final completed version of your HSR form that is being submitted.</p>
          <div className="dropzone-inner">
            <div className="upload-icon" aria-hidden="true">
              <svg width="56" height="48" viewBox="0 0 56 48" fill="none">
                <rect x="6" y="14" width="14" height="18" rx="2" fill="#E8F1FA" stroke="#6BA3D4" />
                <rect x="20" y="10" width="14" height="18" rx="2" fill="#E8F1FA" stroke="#6BA3D4" />
                <rect x="34" y="16" width="14" height="18" rx="2" fill="#E8F1FA" stroke="#6BA3D4" />
                <path
                  d="M28 38c7.18 0 13-5.82 13-13S35.18 12 28 12 15 17.82 15 25s5.82 13 13 13Z"
                  fill="#fff"
                  stroke="#2F7FC1"
                  strokeWidth="2"
                />
                <path d="M28 20v10M23 25l5-5 5 5" stroke="#2F7FC1" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            <p className="drop-label">Drag and drop files</p>
            <button
              type="button"
              className="file-btn"
              disabled={locked}
              onClick={() => fileInputRef.current?.click()}
            >
              {hsrFile ? 'Replace file' : 'Select files'}
            </button>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            hidden
            disabled={locked}
            onChange={(e) => acceptFile(e.target.files?.[0])}
          />
          {hsrFile ? (
            <p className="file-name">{hsrFile.name}</p>
          ) : (
            <p className="hint muted">Accepted file types: PDF.</p>
          )}
        </div>

        <label>
          <span className="req">*</span> Filing Name
          <input
            value={form.filingName}
            onChange={(e) => updateField('filingName', e.target.value)}
            disabled={locked}
            readOnly={submitted}
            placeholder="Enter a response"
            required
          />
          <span className="hint">Elavon Transaction ID is added automatically after payment (not entered here).</span>
        </label>

        <div className="name-row">
          <label>
            <span className="req">*</span> Date Submitting to California
            <input
              type="date"
              value={form.dateSubmittingToCalifornia}
              onChange={(e) => updateField('dateSubmittingToCalifornia', e.target.value)}
              disabled={locked}
              readOnly={submitted}
              required
            />
          </label>
          <label>
            <span className="req">*</span> Submission Date
            <input
              type="date"
              value={form.submissionDate}
              onChange={(e) => updateField('submissionDate', e.target.value)}
              disabled={locked}
              readOnly={submitted}
              required
            />
          </label>
        </div>

        <label>
          <span className="req">*</span> City Name
          <input
            value={form.cityName}
            onChange={(e) => updateField('cityName', e.target.value)}
            disabled={locked}
            readOnly={submitted}
            placeholder="Enter a response"
            required
          />
        </label>

        <div className="name-row">
          <label>
            <span className="req">*</span> Joint Venture
            <select
              value={form.jointVenture}
              onChange={(e) => updateField('jointVenture', e.target.value)}
              disabled={locked}
              required
            >
              <option value="">Select an option</option>
              {YES_NO.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="req">*</span> Filed By
            <select
              value={form.filedBy}
              onChange={(e) => updateField('filedBy', e.target.value)}
              disabled={locked}
              required
            >
              <option value="">Select an option</option>
              {FILED_BY.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="name-row">
          <label>
            <span className="req">*</span> Person Filing
            <select
              value={form.personFiling}
              onChange={(e) => updateField('personFiling', e.target.value)}
              disabled={locked}
              required
            >
              <option value="">Select an option</option>
              {PERSON_FILING.map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="req">*</span> Subject to Non-US Filing Requirements
            <select
              value={form.subjectToNonUsFiling}
              onChange={(e) => updateField('subjectToNonUsFiling', e.target.value)}
              disabled={locked}
              required
            >
              <option value="">Select an option</option>
              {YES_NO.filter((o) => o !== 'TBD').map((o) => (
                <option key={o} value={o}>
                  {o}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="name-row">
          <label>
            <span className="req">*</span> Amount (USD)
            <input
              type="number"
              min="0.01"
              step="0.01"
              value={form.amount}
              onChange={(e) => updateField('amount', e.target.value)}
              disabled={locked}
              readOnly={submitted}
              required
            />
          </label>
          <label>
            First name
            <input
              value={form.firstName}
              onChange={(e) => updateField('firstName', e.target.value)}
              disabled={locked}
              readOnly={submitted}
              placeholder="Optional"
            />
          </label>
        </div>

        <label>
          <span className="req">*</span> Email
          <input
            type="email"
            value={form.email}
            onChange={(e) => updateField('email', e.target.value)}
            disabled={locked}
            readOnly={submitted}
            placeholder="name@example.com"
            required
          />
        </label>

        {!submitted && (
          <button className="pay-btn" type="submit" disabled={busy}>
            {busy ? 'Processing…' : amountLabel}
          </button>
        )}

        {status?.type === 'success' && submitted && (
          <div className="status status-success success-panel" role="status">
            <p>{status.message}</p>
            <ul>
              <li>
                <strong>Elavon Transaction ID:</strong> {txnId || '—'}
              </li>
              <li>
                <strong>File saved to Box:</strong>
                {savedFiles.length === 0 ? (
                  <span> none reported</span>
                ) : (
                  <ul className="file-list">
                    {savedFiles.map((f) => (
                      <li key={f.name}>
                        {f.name}
                        {f.uploaded ? ' ✓' : f.error ? ` (${f.error})` : ''}
                        {f.metadataApplied ? ' (form fields as metadata)' : ''}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            </ul>
            <button type="button" className="again-btn" onClick={startAnother}>
              Submit another
            </button>
          </div>
        )}

        {status && status.type !== 'success' && (
          <div className={`status status-${status.type}`} role="status">
            <p>{status.message}</p>
            {status.detail && (
              <ul>
                {status.detail.elavonTxnId && (
                  <li>Elavon Transaction ID: {status.detail.elavonTxnId}</li>
                )}
                <li>Outcome: {status.detail.outcome || '—'}</li>
                {(status.detail.files || []).map((f) => (
                  <li key={f.filename}>
                    {f.filename}
                    {f.box?.fileId
                      ? ` → Box (${f.box.fileId})`
                      : f.box?.skipped
                        ? ` → skipped (${f.box.reason})`
                        : f.box?.error
                          ? ` → Box error: ${f.box.error}`
                          : ''}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </form>

      <footer className="meta">
        <span>Env: {config?.environment || '…'}</span>
        <span>API outbound IP: {serverIp || 'resolving…'}</span>
      </footer>
      </div>
    </div>
  );
}
