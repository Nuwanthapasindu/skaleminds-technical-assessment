# Setup: Docker Compose and project layout

Do this first (minutes 0 to 6). The goal: `docker compose up --build` gives a running app, a database with the schema, and a worker.

## Project layout

```
.
├── docker-compose.yml
├── Dockerfile
├── .env                      # local secrets, not committed
├── .dockerignore             # node_modules, .next
├── package.json
├── next.config.ts
├── tsconfig.json
├── db/
│   └── init/001-schema.sql   # from 02-Data-Model.md
├── data/
│   └── Leave_Balances_2026.xlsx
├── scripts/
│   └── import-workbook.ts    # from 04-Import-and-Seed.md
├── worker/
│   └── reminders.ts          # from 05-Reminders-and-Later.md
├── public/
│   ├── sw.js
│   └── icons/                # icon-192.png, icon-512.png
└── src/
    ├── middleware.ts
    ├── lib/
    │   ├── leave-core.ts         # Part A, pure
    │   ├── leave-core.test.ts    # Vitest
    │   ├── db.ts                 # pg pool and type parsers
    │   ├── session.ts            # signed cookie
    │   └── queries.ts            # SQL helpers used by pages and actions
    └── app/
        ├── layout.tsx
        ├── manifest.ts
        ├── login/page.tsx
        ├── balances/page.tsx
        ├── requests/page.tsx
        ├── requests/new/page.tsx
        ├── approvals/page.tsx
        ├── admin/holidays/page.tsx
        ├── admin/balances/page.tsx
        └── api/preview/route.ts
```

## Dependencies

- Runtime: `next`, `react`, `react-dom`, `pg`, `jose`, `node-cron`, `exceljs`
- Dev: `typescript`, `@types/node`, `@types/react`, `@types/pg`, `vitest`, `tsx`
- Scripts in `package.json`: `dev` (`next dev`), `build`, `start`, `test` (`vitest run`), `import` (`tsx scripts/import-workbook.ts data/Leave_Balances_2026.xlsx`)

## docker-compose.yml (starting point)

```yaml
services:
  db:
    image: postgres:16-alpine
    environment:
      POSTGRES_USER: leave
      POSTGRES_PASSWORD: ${POSTGRES_PASSWORD:-leave_dev_password}
      POSTGRES_DB: leave
      TZ: Asia/Colombo
    volumes:
      - pgdata:/var/lib/postgresql/data
      - ./db/init:/docker-entrypoint-initdb.d:ro
    ports:
      - "5432:5432"
    healthcheck:
      test: ["CMD-SHELL", "pg_isready -U leave -d leave"]
      interval: 3s
      timeout: 3s
      retries: 20

  app:
    build: .
    command: npm run dev
    environment: &app_env
      DATABASE_URL: postgres://leave:${POSTGRES_PASSWORD:-leave_dev_password}@db:5432/leave
      SESSION_SECRET: ${SESSION_SECRET:-dev-only-change-me}
      APP_TIMEZONE: Asia/Colombo
      TZ: Asia/Colombo
    volumes:
      - .:/app
      - /app/node_modules
      - /app/.next
    ports:
      - "3000:3000"
    depends_on:
      db:
        condition: service_healthy

  worker:
    build: .
    command: npx tsx worker/reminders.ts
    environment: *app_env
    volumes:
      - .:/app
      - /app/node_modules
    depends_on:
      db:
        condition: service_healthy

volumes:
  pgdata:
```

## Dockerfile (development image, for speed)

```dockerfile
FROM node:22-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
EXPOSE 3000
CMD ["npm", "run", "dev"]
```

The compose file overrides the command for the worker. A production image (`next build`, `output: "standalone"`, a non-root user) is on the backlog.

## Commands

| What | Command |
| --- | --- |
| Start everything | `docker compose up --build` |
| Run core tests (no database needed) | `npm test` |
| Import the workbook | `docker compose run --rm app npm run import` |
| Reset the database and re-run the schema | `docker compose down -v`, then `docker compose up` |
| Call the reminder logic once | `docker compose run --rm app npx tsx -e "import('./worker/reminders').then(m => m.sendReminders('2026-12-08'))"` |
| See the outbox | `docker compose exec db psql -U leave -c "select * from email_outbox"` |

## Gotchas

- Set the `pg` type parsers for DATE and NUMERIC (see `02-Data-Model.md`), or dates shift by a day and numbers arrive as strings.
- The `/app/node_modules` anonymous volume stops the bind mount from hiding the container's installed packages.
- Init scripts in `db/init` run only when the `pgdata` volume is first created.
- Keep `.env` out of git. The default passwords above are for local development only.
- The database port is published to the host only for convenience. Remove it for any shared environment.
