# GlobalBulls -> Alpaca paper copier

Phone (MacroDroid) catches the X notification for @GlobalBulls1 -> POSTs it to this server ->
server parses it -> places an **Alpaca paper** order -> dashboard shows everything.

Why notifications, not scraping: X blocks scraping and its API is paid. The bell notification is free and instant.

## Run
1. Get **paper** API keys: Alpaca -> Paper Trading -> API Keys.
2. `cp .env.example .env`, fill in `ALPACA_KEY` and `ALPACA_SECRET`.
3. `python3 server.py` (Python 3.8+, no installs). It prints the dashboard link and MacroDroid URL.
4. Build the macro using `MACRODROID_PROMPT.md`.
5. Watch the dashboard in DRY RUN. When the "Parsed" column looks right, set `DRY_RUN=0` and restart.

## Rules the copier follows
- Paper account only (the live Alpaca host is not in the code).
- One clear action and one ticker per post, otherwise ignored. Buy/sell words conflict -> ignored.
- Buy: `$DOLLARS_PER_TRADE` market order; whole-share bracket order (stop + target) when the post has SL and TP.
- Sell/exit: closes the position if held. No shorting.
- Skips duplicates, tickers already held, and anything past `MAX_OPEN_POSITIONS`. Pause button on the dashboard.

Understood format examples: `$NVDA BUY 140 SL 138 TP 145`, `Long $AMD entry 150 stop 147 target 156`, `Exit $TSLA`.
Free-text posts with no ticker/direction are ignored; check the "Signals" table and tweak `parse()` in `server.py`.

Not financial advice. Copying an anonymous signals account is unverified; paper-test for weeks first.
