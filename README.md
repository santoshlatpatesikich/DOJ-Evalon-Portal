# Elavon Lightbox Payments + HSR Intake + Box Archive

Node API + React frontend for **HSR intake** with **Elavon Converge Lightbox** payment. Fill the form, upload the HSR PDF, pay in the hosted modal. On approval, three files go to **Box**; on decline/error, one failure file is created.

## Flow

```
Intake form + HSR PDF
   │  POST /api/payment/token
   ▼
Node API  ──►  Elavon Converge (session token)
   │
   │  PayWithConverge.open(token)  ← Lightbox in browser
   │
   │  POST /api/payment/complete  (multipart: form + PDF + payment)
   ▼
Success → payment JSON + form JSON + HSR PDF  → local + Box
Failure → one failure JSON with all details   → local + Box
```

## Quick start

```bash
cp .env.example .env
# Edit .env with Elavon + Box credentials

npm install
npm run install:all
npm run dev
```

- Frontend: http://localhost:5173  
- API: http://localhost:4000  
- Health: http://localhost:4000/api/health  
- Outbound IP (for Elavon whitelist): http://localhost:4000/api/ip  

## Environment variables

| Variable | Purpose |
|---|---|
| `ELAVON_MERCHANT_ID` | Converge merchant ID |
| `ELAVON_USER_ID` | Hosted Payment API user ID |
| `ELAVON_PIN` | API PIN (server only) |
| `ELAVON_ENV` | `demo` or `live` |
| `ELAVON_DEFAULT_AMOUNT` | Fallback amount |
| `BOX_ACCESS_TOKEN` | Quick start: Box developer token |
| `BOX_FOLDER_ID` | Target Box folder (`0` = root) |
| `BOX_CLIENT_ID` / `BOX_CLIENT_SECRET` / `BOX_ENTERPRISE_ID` / `BOX_JWT_KEY_ID` / `BOX_PRIVATE_KEY_PATH` | Production JWT app auth |
| `CLIENT_ORIGIN` | CORS origin for the React app |

## Intake fields

Required fields match the Box file-request style form:

- Completed HSR Form (PDF upload)
- Filing Name
- Transaction Number (filer unique ID)
- Date Submitting to California
- City Name
- Joint Venture
- Filed By
- Person Filing
- Subject to Non US Filing Requirements
- Submission Date
- Amount (for Elavon)

Payment success auto-captures the **Elavon Transaction ID** — no manual paste step.

## Elavon Lightbox setup

1. In Converge, create a user with **Hosted Payment API** permission.
2. Add your website domain to the **allowed referrer** list (required for Lightbox).
3. Serve the React app over **HTTPS** in production (Converge requires TLS 1.2).
4. Put merchant credentials only in the server `.env` — never in the browser.

Demo endpoints are used when `ELAVON_ENV=demo`. Switch to live with `ELAVON_ENV=live`.

## Static IP for Elavon

Elavon/Converge often needs your **server's public outbound IP** allowlisted for API calls.

1. Deploy this API on a host with a **static egress IP**.
2. Open `GET /api/ip` — it returns the current public outbound IP.
3. Send that IP to Elavon support / your Converge account manager for allowlisting.
4. Also register your **frontend domain** as an allowed Lightbox referrer.

Shopper/client IPs are **not** stored — only the server outbound IP used for allowlisting.

### Hosting options with static IP

| Provider | Approach |
|---|---|
| AWS EC2 / ECS | Attach an Elastic IP (or NAT Gateway Elastic IP) |
| Render | Enable Static Outbound IPs on a paid plan |
| Railway | Static IP addon / private networking egress |
| DigitalOcean Droplet | Reserved IP |
| Google Cloud | Cloud NAT with static IP |

## Box archive behavior

### Success (approved)

Writes and uploads three files:

```
txn_<timestamp>_<id>_payment.json   ← Elavon payment + txn id
txn_<timestamp>_<id>_form.json      ← intake field values
txn_<timestamp>_<id>_<hsr>.pdf      ← uploaded HSR form
```

### Failure (declined / error)

Writes and uploads **one** file only:

```
txn_<timestamp>_<id>_failure.json   ← form + payment + error details
```

Cancelled payments upload nothing.

Set `BOX_ENABLED=false` to skip uploads (local files still save).

### Box auth options

**A. Developer token (fast local test)**  
Create a token in the Box Developer Console and set `BOX_ACCESS_TOKEN`. Tokens expire in about 60 minutes.

**B. JWT / Server app (production)**  
Create a Custom App with JWT auth, download the config, place the private key at `server/secrets/box_private_key.pem`, and fill the JWT env vars. Authorize the app in your Box Admin Console.

## API reference

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/health` | Service health |
| `GET` | `/api/ip` | Public outbound IP for Elavon |
| `GET` | `/api/payment/config` | Lightbox script URL + defaults |
| `POST` | `/api/payment/token` | Create Converge session token |
| `POST` | `/api/payment/complete` | Multipart intake + payment archive |

### Complete body (multipart)

| Part | Type | Description |
|---|---|---|
| `hsrForm` | file | PDF (required on success path) |
| `form` | JSON string | Intake field values |
| `payment` | JSON string | Elavon Lightbox response |
| `outcome` | text | `success` or `failure` |
| `status` | text | `approved` / `declined` / `error` |
| `amount` | text | Charged amount |
| `error` | text | Optional failure message |

## Production notes

1. Build the React app: `npm run build`
2. Start API: `npm start` or `npm run start:prod` (build + start)
3. Put TLS in front (nginx + Let's Encrypt) — see **[deploy/DEPLOY.md](deploy/DEPLOY.md)**
4. Use an **Elastic IP** (AWS) for static outbound IP → Elavon allowlist
5. Set `CLIENT_ORIGIN=https://your-domain.com` and `NODE_ENV=production` in `.env`
6. Keep secrets in a vault / host env — never commit `.env`
7. Confirm Converge allowed referrers match your live HTTPS domain

### Deploy with HTTPS + static IP

Full step-by-step: **[deploy/DEPLOY.md](deploy/DEPLOY.md)** (EC2 + Elastic IP + nginx + Certbot)

Quick checklist:

1. EC2 Ubuntu + **Elastic IP**
2. DNS A record → Elastic IP
3. Copy repo + `.env` to server
4. `sudo bash deploy/setup-server.sh your-domain.com`
5. `sudo certbot --nginx -d your-domain.com`
6. Send `https://your-domain.com/api/ip` to Elavon
7. Add `https://your-domain.com` in Converge allowed referrers

## Project layout

```
elavon-api/
├── client/                 React + Vite intake UI
├── server/
│   ├── src/                Express API, Elavon + Box services
│   └── data/transactions/  Local archive
├── .env.example
└── package.json            Root scripts (dev both apps)
```
