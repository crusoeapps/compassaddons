#!/usr/bin/env python3
"""GlobalBulls -> Alpaca PAPER trade copier.

MacroDroid (phone) forwards the text of X/Twitter notifications from the
@GlobalBulls1 account to POST /signal. This server parses the text, and places
PAPER orders on Alpaca. A dashboard at / shows signals, orders, positions, P&L.

Standard library only. Paper trading only: the live API host is not used anywhere.
"""
import hashlib, hmac, json, math, os, re, secrets, sys, threading, time
import urllib.error, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

HERE = Path(__file__).resolve().parent
PAPER_URL = "https://paper-api.alpaca.markets/v2"   # paper only - never the live host
DATA_URL = "https://data.alpaca.markets/v2"
LOG = HERE / "signals.jsonl"


def load_env():
    f = HERE / ".env"
    if f.exists():
        for line in f.read_text().splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))


load_env()
KEY = os.environ.get("ALPACA_KEY", "")
SECRET = os.environ.get("ALPACA_SECRET", "")
DOLLARS = float(os.environ.get("DOLLARS_PER_TRADE", "1000"))
MAX_POS = int(os.environ.get("MAX_OPEN_POSITIONS", "5"))
DRY_RUN = os.environ.get("DRY_RUN", "1") != "0"      # default: log only, place nothing
PORT = int(os.environ.get("PORT", "8080"))
HOST = os.environ.get("BIND", "0.0.0.0")   # set BIND=127.0.0.1 when behind a reverse proxy
TOKEN = os.environ.get("WEBHOOK_TOKEN", "")
if not TOKEN:
    TOKEN = secrets.token_urlsafe(12)
    with open(HERE / ".env", "a") as f:
        f.write(f"\nWEBHOOK_TOKEN={TOKEN}\n")
    print(f"Generated WEBHOOK_TOKEN and saved it to .env: {TOKEN}")

state = {"paused": False}
signals = []                 # newest last
lock = threading.Lock()


# ---------- Alpaca ----------
def alpaca(method, path, body=None, data=False):
    url = (DATA_URL if data else PAPER_URL) + path
    req = urllib.request.Request(
        url, method=method,
        data=json.dumps(body).encode() if body is not None else None,
        headers={"APCA-API-KEY-ID": KEY, "APCA-API-SECRET-KEY": SECRET,
                 "Content-Type": "application/json", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            raw = r.read()
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"Alpaca {e.code}: {e.read().decode()[:200]}")
    except Exception as e:
        raise RuntimeError(f"Alpaca request failed: {e}")


def last_price(sym):
    try:
        t = alpaca("GET", f"/stocks/{sym}/trades/latest?feed=iex", data=True)
        return float(t["trade"]["p"])
    except Exception:
        return None


# ---------- parsing ----------
NOT_TICKERS = {"A", "I", "BUY", "SELL", "LONG", "SHORT", "STOP", "LOSS", "TP", "SL", "TARGET", "ENTRY",
               "AT", "THE", "AND", "FOR", "USA", "US", "ETF", "CEO", "IPO", "AI", "NEW", "ALERT", "FREE",
               "JOIN", "ALL", "NOW", "YOU", "ARE", "OUT", "GDP", "CPI", "FED", "FOMC", "USD"}
BUY_RE = re.compile(r"(?i)\b(buy|bought|long|entry|entering)\b")
SELL_RE = re.compile(r"(?i)\b(sell|sold|exit|exited|exiting|trim|trimmed|stopped out)\b")
NUM = r"\W{0,3}\$?(\d+(?:\.\d+)?)"
SL_RE = re.compile(r"(?i)\b(?:sl|stop(?:[\s-]*loss)?)\b" + NUM)
TP_RE = re.compile(r"(?i)\b(?:tp\d?|targets?|take[\s-]*profit)\b" + NUM)
ENTRY_RE = re.compile(r"(?i)(?:\bentry|@|\bat\b|\bbuy\b|\blong\b)" + NUM)


def parse(text):
    t = " ".join(text.split())
    buy, sell = bool(BUY_RE.search(t)), bool(SELL_RE.search(t))
    out = {"action": None, "symbol": None, "sl": None, "tp": None, "entry": None, "why": ""}
    if buy == sell:
        out["why"] = "no clear buy/sell wording" if not buy else "both buy and sell wording"
        return out
    out["action"] = "buy" if buy else "sell"
    syms = [s.upper() for s in re.findall(r"\$([A-Za-z]{1,5})\b", t)]
    if not syms:
        syms = re.findall(r"(?i:\b(?:buy|bought|long|sell|sold|exit|exited|exiting)\s+)\$?([A-Z]{1,5})\b", t)
    syms = list(dict.fromkeys(s for s in syms if s not in NOT_TICKERS))
    if len(syms) != 1:
        out["action"] = None
        out["why"] = "no ticker found" if not syms else f"several tickers ({', '.join(syms)})"
        return out
    out["symbol"] = syms[0]
    for k, rx in (("sl", SL_RE), ("tp", TP_RE), ("entry", ENTRY_RE)):
        m = rx.search(t)
        if m:
            out[k] = float(m.group(1))
    return out


# ---------- copy logic ----------
def positions():
    return alpaca("GET", "/positions")


def handle(text, source):
    now = time.time()
    p = parse(text)
    h = hashlib.sha1(" ".join(text.lower().split()).encode()).hexdigest()[:12]
    rec = {"id": h, "ts": now, "source": source, "text": text[:500], "parsed": p,
           "status": "ignored", "detail": p["why"], "order_id": None}

    with lock:
        dup = any(s["id"] == h and now - s["ts"] < 6 * 3600 and s["status"] != "ignored" for s in signals)
    try:
        if p["action"] is None:
            pass
        elif dup:
            rec.update(status="skipped", detail="duplicate of a recent signal")
        elif state["paused"]:
            rec.update(status="skipped", detail="copier is paused")
        elif p["action"] == "buy":
            do_buy(p, rec)
        else:
            do_sell(p, rec)
    except Exception as e:
        rec.update(status="error", detail=str(e))
    with lock:
        signals.append(rec)
        del signals[:-300]
        with open(LOG, "a") as f:
            f.write(json.dumps(rec) + "\n")
    return rec


def do_buy(p, rec):
    sym = p["symbol"]
    held = {x["symbol"] for x in positions()}
    if sym in held:
        return rec.update(status="skipped", detail=f"already holding {sym}")
    if len(held) >= MAX_POS:
        return rec.update(status="skipped", detail=f"max {MAX_POS} open positions reached")
    price = last_price(sym) or p["entry"]
    order = {"symbol": sym, "side": "buy", "type": "market", "time_in_force": "day"}
    bracket = bool(price and p["sl"] and p["tp"] and p["sl"] < price < p["tp"])
    if bracket:
        qty = math.floor(DOLLARS / price)
        if qty < 1:
            return rec.update(status="skipped", detail=f"${DOLLARS:.0f} buys less than 1 share at ${price}")
        order.update(qty=str(qty), order_class="bracket",
                     take_profit={"limit_price": str(p["tp"])}, stop_loss={"stop_price": str(p["sl"])})
    else:
        order["notional"] = str(DOLLARS)
    desc = f"BUY {sym} " + (f"{order['qty']} sh, SL {p['sl']} TP {p['tp']}" if bracket else f"${DOLLARS:.0f}, no bracket")
    if DRY_RUN:
        return rec.update(status="dry_run", detail="would " + desc)
    r = alpaca("POST", "/orders", order)
    rec.update(status="ordered", detail=desc, order_id=r.get("id"))


def do_sell(p, rec):
    sym = p["symbol"]
    if sym not in {x["symbol"] for x in positions()}:
        return rec.update(status="skipped", detail=f"no {sym} position to sell")
    if DRY_RUN:
        return rec.update(status="dry_run", detail=f"would close {sym}")
    r = alpaca("DELETE", f"/positions/{sym}")
    rec.update(status="ordered", detail=f"closed {sym}", order_id=(r or {}).get("id"))


# ---------- dashboard state ----------
_cache = {"t": 0, "v": None}


def snapshot():
    if time.time() - _cache["t"] < 4 and _cache["v"]:
        return _cache["v"]
    s = {"errors": []}
    for name, path in (("account", "/account"), ("positions", "/positions"),
                       ("orders", "/orders?status=all&limit=25&direction=desc")):
        try:
            s[name] = alpaca("GET", path)
        except Exception as e:
            s[name] = None
            s["errors"].append(str(e))
    _cache.update(t=time.time(), v=s)
    return s


def api_state():
    s = dict(snapshot())
    with lock:
        s["signals"] = signals[-60:][::-1]
    s["settings"] = {"dry_run": DRY_RUN, "paused": state["paused"], "dollars": DOLLARS, "max_pos": MAX_POS}
    return s


# ---------- http ----------
class H(BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def send(self, code, body, ctype="application/json"):
        b = body if isinstance(body, bytes) else (json.dumps(body) if ctype == "application/json" else body).encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype + "; charset=utf-8")
        self.send_header("Content-Length", str(len(b)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(b)

    def authed(self, q):
        tok = (q.get("token") or [self.headers.get("X-Token", "")])[0]
        return hmac.compare_digest(tok, TOKEN)

    def do_GET(self):
        u = urlparse(self.path)
        if u.path == "/":
            return self.send(200, (HERE / "dashboard.html").read_bytes(), "text/html")
        if u.path == "/api/state":
            if not self.authed(parse_qs(u.query)):
                return self.send(401, {"error": "bad token"})
            return self.send(200, api_state())
        self.send(404, {"error": "not found"})

    def do_POST(self):
        u = urlparse(self.path)
        q = parse_qs(u.query)
        if not self.authed(q):
            return self.send(401, {"error": "bad token"})
        n = min(int(self.headers.get("Content-Length") or 0), 20000)
        body = self.rfile.read(n).decode("utf-8", "replace")
        if u.path == "/signal":
            text = body
            try:
                j = json.loads(body)
                if isinstance(j, dict):
                    text = j.get("text") or " ".join(str(v) for v in j.values())
            except ValueError:
                pass
            if not text.strip():
                return self.send(400, {"error": "empty text"})
            rec = handle(text, (q.get("source") or ["macrodroid"])[0])
            return self.send(200, {"status": rec["status"], "detail": rec["detail"]})
        if u.path == "/api/pause":
            state["paused"] = not state["paused"]
            return self.send(200, {"paused": state["paused"]})
        self.send(404, {"error": "not found"})


def main():
    if LOG.exists():
        for line in LOG.read_text().splitlines()[-300:]:
            try:
                signals.append(json.loads(line))
            except ValueError:
                pass
    if not (KEY and SECRET):
        print("WARNING: ALPACA_KEY / ALPACA_SECRET missing - set them in .env (paper keys).")
    print(f"Mode: {'DRY RUN (no orders)' if DRY_RUN else 'PAPER TRADING (orders ON)'} | ${DOLLARS:.0f}/trade | max {MAX_POS} positions")
    print(f"Dashboard: http://localhost:{PORT}/?token={TOKEN}")
    print(f"MacroDroid URL: http://<this-computer-IP>:{PORT}/signal?token={TOKEN}")
    ThreadingHTTPServer((HOST, PORT), H).serve_forever()


if __name__ == "__main__":
    main()
