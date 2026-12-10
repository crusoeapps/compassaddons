# Run the copier free on Oracle Cloud (Always Free)

You do these steps in your own Oracle and DuckDNS accounts. Use Alpaca **paper** keys only.

## 1. Free address (2 min)
duckdns.org -> sign in -> create a subdomain (e.g. `mybulls`). Copy your **token**.

## 2. Create the VM (10 min)
1. cloud.oracle.com -> sign up (card needed for verification; pick your home region carefully, it can't change).
2. Compute -> Instances -> **Create instance**.
   - Image: **Ubuntu 22.04 or 24.04**.
   - Shape: **VM.Standard.E2.1.Micro** (Always Free AMD). If you pick the Arm A1 shape and see "out of capacity", use the Micro.
   - Networking: keep "assign a public IPv4 address" ticked.
   - SSH keys: **Generate a key pair and download the private key** (keep it safe).
3. Optional but recommended: upgrade the account to **Pay As You Go** (Billing). You still pay $0 inside the free limits, and it should stop Oracle reclaiming idle free VMs.

## 3. Get the code onto the VM
```
ssh -i path/to/private.key ubuntu@VM_PUBLIC_IP
git clone -b claude/inspiring-ptolemy-liahwk https://github.com/crusoeapps/compassaddons.git
cd compassaddons/globalbulls-copier
bash deploy/oracle/setup.sh
```
The script asks for your DuckDNS name and token, pauses for you to edit `.env` (add `ALPACA_KEY` and `ALPACA_SECRET`), then installs everything and prints your links. (If the repository is private, clone it with your GitHub login or copy the folder up with `scp -r`.)

## 4. Open ports 80 and 443 in Oracle (the script cannot do this)
Networking -> Virtual Cloud Networks -> your VCN -> Subnet -> **Security List** -> Add Ingress Rules:
Source CIDR `0.0.0.0/0`, protocol TCP, destination port `80`; add a second rule for `443`.
Do **not** open 8080. The app only listens on the VM itself.

## 5. Point MacroDroid at it
Use the `https://<name>.duckdns.org/signal?token=...` link the script printed (replace the `http://YOUR-PC-IP:8080` URL in `MACRODROID_PROMPT.md`). Open the dashboard link to confirm. Leave `DRY_RUN=1` until the parsing looks right, then set `DRY_RUN=0` in `.env` and run `sudo systemctl restart copier`.

## Everyday commands
| What | Command |
|---|---|
| Is it running? | `systemctl status copier` |
| Live logs | `journalctl -u copier -f` |
| Restart after editing `.env` | `sudo systemctl restart copier` |
| Update the code | `git pull && sudo systemctl restart copier` |

## Troubleshooting
- Browser says site can't be reached: step 4 not done, or DuckDNS name not yet pointing at the VM (`cat ~/duckdns/last.log` should say OK).
- Certificate error right after setup: wait a minute, Caddy is fetching its certificate (`journalctl -u caddy`).
- Dashboard shows an Alpaca 401: wrong or live (non-paper) keys in `.env`.
