# NovaSync

Desktop app that syncs cloud databases down to your local machine. Built with Electron Forge, React, and TypeScript.

## Develop

```bash
npm install
node scripts/generate-branding.js
npm start
```

## Package

```bash
npm run make          # current platform
npm run make:mac
npm run make:win
npm run make:linux
```

Windows ships a branded NSIS wizard (Welcome → License → Folder → Install → Finish). macOS ships a DMG. Linux ships `.deb`, `.rpm`, and AppImage.

## Engines

**Wave A:** PostgreSQL, MySQL/MariaDB, SQLite, MongoDB  
**Wave B:** SQL Server, Redis/Valkey, Elasticsearch/OpenSearch, DuckDB

Passwords live in Electron `safeStorage`. The renderer never talks to database drivers directly.
