# Discord setup

How to create a bot application, invite it and find the IDs the bot needs. Do this once for the club's real bot, and once more for each personal **test bot** you use during development.

## 1. Create the application

1. Go to the [Discord Developer Portal](https://discord.com/developers/applications) → **New Application**. Name it, e.g. `UC DEVS` (or `UC DEVS test – <your name>` for a test bot).
2. **Bot** tab:
   - **Reset Token** and copy it. This is `DISCORD_TOKEN`. Discord shows it once; if you lose it, reset it again.
   - Leave all three **Privileged Gateway Intents** off. The bot doesn't need them.
   - For a test bot, you can turn off **Public Bot** so only you can invite it.

**The token is a password.** Anyone with it can act as the bot. Never commit it, paste it in Discord, or put it in a screenshot. If it leaks, reset it straight away and update `.env` wherever the bot runs.

## 2. Invite it to the server

1. **OAuth2 → URL Generator**.
2. Scopes: `bot` and `applications.commands`. The second one isn't used yet, but it means future slash commands won't need a re-invite.
3. Bot permissions: **View Channels** only.
4. Open the generated URL and pick the server. You need the **Manage Server** permission there.

## 3. Find the server ID

1. Discord → User Settings → Advanced → turn on **Developer Mode**.
2. Right-click the server icon → **Copy Server ID**. This is `DISCORD_GUILD_ID`.

## 4. Check it works

Start the bot ([Development](development.md#running)) and look for:

```
logging in
logged in            user: "UC DEVS#1234"
ready; running initial resync
sync sent            events: 2, accepted: 2
```

If you see `bot is not in the configured guild; invite it first`, the bot isn't in the server whose ID you set: redo step 2 or check the ID.

## Test servers

Never test against the real UC DEVS server: test events would appear on the live website. For development:

1. Create your own Discord server (the **+** in the server list → Create My Own).
2. Create a test bot (step 1) and invite it there (step 2).
3. Use that bot's token and that server's ID in your `.env`.

## Scheduled events, from Discord's side

The bot reads **scheduled events** (the server name → **Events**, or **Create Event**). Things worth knowing when testing:

- **Location types:** "Somewhere Else" events have a typed location. "Voice Channel" and "Stage Channel" events show on the site as `Discord: #<channel>`.
- **Cover image:** optional. It becomes the event banner on the site.
- **Status:** events show on the site while they're *scheduled* or *active*. Ending or cancelling an event removes it from the site.
- Creating events needs the **Create Events** permission in the server (Manage Events to edit other people's).
