# UC DEVS Discord bot

The Discord bot for UC DEVS, the developer society at the University of Canberra. It pushes the club Discord server's **scheduled events**, with their cover images, to the [UC DEVS website](https://github.com/UC-Devs-Club/UCDEVS-Website) within seconds of them being created, edited or deleted.

Syncing events is its only job for now. Every feature is a self-contained module, so new ones (slash commands, roles, reminders) can be added without touching the rest.

## Quick start

You'll need Node 22 or newer, npm 10 or newer, and a **test** Discord bot and server ([Discord setup](docs/discord-setup.md)).

```bash
npm install
cp .env.example .env     # test bot token, test server ID, website sync URL and secret
npm run dev              # restarts on save
```

To see it working end to end, run the website's backend next to it: [Development → Running](docs/development.md#running).

## Documentation

| Doc | Read it when you want to… |
|---|---|
| [Architecture](docs/architecture.md) | See how the core, the modules and the website connection fit together |
| [Event sync](docs/event-sync.md) | Understand when and what the bot sends, the contract, signing and retries |
| [Discord setup](docs/discord-setup.md) | Create a bot application, invite it, find the server ID, set up a test server |
| [Development](docs/development.md) | Set up, configure, run against the website locally, add a module |
| [Deployment](docs/deployment.md) | Run it with the website's Docker Compose, ship a change, rotate secrets |
| [Maintenance](docs/maintenance.md) | Update dependencies, read the logs, fix common problems |

## Stack

| | |
|---|---|
| Runtime | Node 22, TypeScript 7 (ES modules) |
| Discord | discord.js 14 |
| Validation | zod 4 (config and the sync contract) |
| Logging | pino (JSON in production, pretty in a terminal) |
| Tests | vitest |
| Deploy | Docker, as a service in the website's Docker Compose project |

## Repository layout

```
src/
  index.ts                 entry point: config, client, modules, shutdown
  core/                    config, logger, Discord client, module interface and registry
  contract/events.v1.ts    the sync payload schema (the website keeps an identical copy)
  modules/event-sync/      the event sync feature           → docs/event-sync.md
test/                      vitest
docs/                      maintainer documentation
plan.md                    the original design document
Dockerfile
.env.example
```

## Roadmap

- [x] Event sync: scheduled events and cover images to the website
- [ ] Send to more than one website (production and staging) from the one bot
- [ ] Slash commands (registration isn't built yet; the invite already allows them)
- [ ] CI: type-check, test and build on pull requests (GitHub Actions)

## License

[MIT](LICENSE)
