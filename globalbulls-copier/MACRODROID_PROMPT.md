# MacroDroid prompt (paste into MacroDroid's "Create with AI" / assistant)

Replace `YOUR-PC-IP` and `YOUR-TOKEN` first (the server prints both when it starts).

```
Create a macro called "GlobalBulls Copier".

Trigger: Notification Received
 - Application: X (Twitter)
 - Notification text/title contains: GlobalBulls
 - Do not trigger for notifications that are ongoing/silent.

Action: HTTP Request
 - Method: POST
 - URL: http://YOUR-PC-IP:8080/signal?token=YOUR-TOKEN
 - Content type: text/plain
 - Request body: {not_title} {not_text}
   (use the magic-text picker: Notification Title, then Notification Text)
 - Do not block next actions. Timeout 20 seconds.

Constraint: none. Do not show a notification or toast on success.
```

## Manual steps if the AI builder gets it wrong
1. On the X app, open @GlobalBulls1 and tap the **bell** (already on in your screenshot) -> **All posts**.
2. Android Settings -> Apps -> X -> Notifications: allowed. Give MacroDroid **Notification Access**.
3. MacroDroid -> Add Macro -> Trigger **Notification Received** -> pick X -> text contains `GlobalBulls`.
4. Action **HTTP Request (POST)** to the URL above, body = notification title + text.
5. Tap **Test Macro**; a "TEST" row should appear on the dashboard.

Phone and computer must be on the same Wi-Fi. Away from home, run
`cloudflared tunnel --url http://localhost:8080` and use the https URL it prints instead of `http://YOUR-PC-IP:8080`.
