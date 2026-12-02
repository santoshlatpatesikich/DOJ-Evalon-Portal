# Deploy with HTTPS + static IP (AWS EC2)

Use one **EC2 instance** with an **Elastic IP**. That gives you:

- **Static outbound IP** → Elavon API allowlist (`GET /api/ip`)
- **HTTPS** → required for Elavon Lightbox in production
- **Single URL** → React + API on the same domain (no CORS issues)

## Prerequisites

| Item | Notes |
|---|---|
| AWS account | EC2 + Elastic IP |
| Domain name | e.g. `hsr.yourcompany.com` |
| DNS access | A record → Elastic IP |
| `.env` filled | Elavon + Box credentials |
| Converge | Add your domain as allowed Lightbox referrer |

## Step 1 — Launch EC2

1. **AMI:** Ubuntu 22.04 or 24.04 LTS  
2. **Instance type:** `t3.small` (or `t3.micro` for demo)  
3. **Key pair:** create/download `.pem` for SSH  
4. **Security group inbound:**
   - SSH `22` — your IP only (recommended)
   - HTTP `80` — `0.0.0.0/0`
   - HTTPS `443` — `0.0.0.0/0`
5. **Storage:** 20 GB gp3 is enough  

## Step 2 — Elastic IP (static IP)

1. EC2 → **Elastic IPs** → **Allocate**
2. **Associate** with your instance
3. Note the IP — this is what you give **Elavon** for allowlisting

Outbound API calls from this instance use the same Elastic IP (no NAT needed on a plain EC2).

## Step 3 — DNS

Create an **A record**:

```
hsr.yourcompany.com  →  <Elastic-IP>
```

Wait for DNS to propagate (often 5–30 minutes).

## Step 4 — Deploy code on the server

```bash
# From your laptop
scp -i your-key.pem -r elavon-api ubuntu@<ELASTIC-IP>:~/

ssh -i your-key.pem ubuntu@<ELASTIC-IP>
cd ~/elavon-api
cp .env.example .env
nano .env   # fill Elavon + Box; set production values below
```

**Production `.env` keys:**

```env
NODE_ENV=production
PORT=4000
CLIENT_ORIGIN=https://hsr.yourcompany.com

ELAVON_ENV=demo
ELAVON_MERCHANT_ID=...
ELAVON_USER_ID=...
ELAVON_PIN=...

BOX_ENABLED=true
BOX_FOLDER_ID=...
# BOX_ACCESS_TOKEN=...  OR JWT fields
```

Run setup:

```bash
sudo bash deploy/setup-server.sh hsr.yourcompany.com
sudo systemctl restart elavon-api
```

## Step 5 — HTTPS (Let’s Encrypt)

After DNS points to the server and the app responds on port 80:

```bash
sudo certbot --nginx -d hsr.yourcompany.com
```

Then switch to the full nginx config (HTTP → HTTPS redirect):

```bash
sudo sed "s/YOUR_DOMAIN/hsr.yourcompany.com/g" deploy/nginx.conf \
  | sudo tee /etc/nginx/sites-available/elavon-api
sudo ln -sf /etc/nginx/sites-available/elavon-api /etc/nginx/sites-enabled/elavon-api
sudo nginx -t && sudo systemctl reload nginx
```

Verify: `https://hsr.yourcompany.com/api/health`

## Step 6 — Elavon + Converge

1. Open `https://hsr.yourcompany.com/api/ip` — copy **outboundIp**
2. Send that IP to Elavon / Converge support for **API allowlisting**
3. In Converge admin, add allowed **referrer**: `https://hsr.yourcompany.com`
4. Test Pay button on the live HTTPS URL

## Step 7 — Redeploy after code changes

```bash
ssh ubuntu@<ELASTIC-IP>
cd ~/elavon-api
git pull   # or rsync/scp new files
npm run install:all
npm run build
sudo systemctl restart elavon-api
```

**Elastic IP stays the same** — no need to re-whitelist with Elavon unless you release the IP.

## Useful commands

```bash
sudo systemctl status elavon-api
sudo journalctl -u elavon-api -f
curl -s https://hsr.yourcompany.com/api/health
curl -s https://hsr.yourcompany.com/api/ip
```

## Troubleshooting

| Issue | Fix |
|---|---|
| Lightbox won’t open | Domain must be HTTPS + in Converge allowed referrers |
| Token API fails | Check Elavon credentials + static IP allowlisted |
| Box upload fails | Refresh token or use JWT app; check folder ID + app auth |
| 413 on PDF upload | nginx `client_max_body_size 30M` (already in deploy config) |
| CORS error | `CLIENT_ORIGIN` must exactly match `https://your-domain` |

## Cost (rough)

- EC2 `t3.micro`: ~$8–10/mo (demo)
- Elastic IP: free while attached to running instance
- Domain: varies
- Let’s Encrypt: free
