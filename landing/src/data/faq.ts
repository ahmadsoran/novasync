export interface FaqItem {
  q: string
  a: string
}

/**
 * Frequently asked questions for the landing page. Written in plain
 * question and answer form for AEO (skill A7).
 */
export const FAQ: FaqItem[] = [
  {
    q: 'Which databases does NovaSync support?',
    a: 'Eight engines: PostgreSQL, MySQL and MariaDB, SQL Server, SQLite, DuckDB, MongoDB, Redis and Valkey, and Elasticsearch and OpenSearch. Each one is spoken to natively, with introspection tuned to its resource model.',
  },
  {
    q: 'Where are my credentials stored?',
    a: 'On your device only. Passwords are encrypted with Electron safeStorage, tied to your OS keychain, and the renderer never sees them. Connection URIs are redacted everywhere they appear in the UI.',
  },
  {
    q: 'Does NovaSync modify my cloud database?',
    a: 'No. NovaSync reads from your cloud source and writes to your local target. The cloud database is treated as read only during a sync, so your production data stays untouched.',
  },
  {
    q: 'Is NovaSync free?',
    a: 'Yes. NovaSync is open source under the MIT license and free to use. You can audit every line, build it yourself, and contribute back.',
  },
  {
    q: 'Which platforms are supported?',
    a: 'macOS, Windows, and Linux. macOS ships a DMG, Windows ships a branded NSIS installer, and Linux ships .deb, .rpm, and AppImage builds.',
  },
  {
    q: 'Does it work offline?',
    a: 'Yes. NovaSync is a desktop app that runs locally. Once installed it needs network only to reach your cloud source during a sync. Everything else, including credentials and connection metadata, stays on your machine.',
  },
  {
    q: 'Can I sync across different engines?',
    a: 'Yes. You can sync from any supported source to any supported target. NovaSync maps types across engines and flags lossy conversions up front so you know what will be coerced before you run the job.',
  },
  {
    q: 'How is this different from pg_dump or mysqldump?',
    a: 'No dump files. NovaSync streams rows directly from the cloud source into the local target, works across engines, shows live row based progress, and keeps credentials encrypted on your device. There is no intermediate file to copy, restore, or clean up.',
  },
]
