export type FeatureMockupKey =
  | 'connections'
  | 'introspect'
  | 'sync'
  | 'terminal'
  | 'advanced'

export interface Feature {
  id: string
  /** Small label above the title. */
  kicker: string
  /** Bold benefit headline (skill A5). */
  title: string
  /** Supporting description with proof or detail. */
  description: string
  /** Three outcome-driven bullets. */
  bullets: string[]
  /** Which CSS mockup to show on the right. */
  mockup: FeatureMockupKey
}

/**
 * The five features showcased in the scroll-linked features section. Each
 * panel drives a screenshot crossfade as it enters the viewport center.
 */
export const FEATURES: Feature[] = [
  {
    id: 'connections',
    kicker: 'Step 01',
    title: 'Add and organize every connection',
    description:
      'Register cloud sources and local targets with engine-specific fields, URIs, or file pickers. Test before you save, then group them into colored folders.',
    bullets: [
      'Cloud and local sections with search and drag-to-folder',
      'Test connection before anything is saved',
      'Bulk-import a whole server into one connection per database',
    ],
    mockup: 'connections',
  },
  {
    id: 'introspect',
    kicker: 'Step 02',
    title: 'See your schema before you sync',
    description:
      'NovaSync introspects tables, collections, indices, and key groups with live row counts so you know exactly what is about to move.',
    bullets: [
      'Row counts and sizes for every resource',
      'Refresh introspection on demand',
      'Search and filter across thousands of tables',
    ],
    mockup: 'introspect',
  },
  {
    id: 'sync',
    kicker: 'Step 03',
    title: 'Run a sync across any two engines',
    description:
      'Pick a cloud source and a local target, choose the resources, and stream. Cross-engine type mapping is handled for you, with lossy coercion called out.',
    bullets: [
      'Select all or individual tables and collections',
      'Overwrite versus new badges per resource',
      'Cross-engine type mapping with warnings',
    ],
    mockup: 'sync',
  },
  {
    id: 'terminal',
    kicker: 'Step 04',
    title: 'Watch every row flow live',
    description:
      'A real terminal streams sync logs and row-based progress, not log-line counts. Cancel mid-run and jump back to a running job from anywhere via the title bar chip.',
    bullets: [
      'Row-based progress bar, not log counting',
      'Cancel a sync without losing completed tables',
      'Background sync chip follows you across views',
    ],
    mockup: 'terminal',
  },
  {
    id: 'advanced',
    kicker: 'Step 05',
    title: 'Advanced options and clone mode',
    description:
      'Include schema DDL, drop existing tables, disable foreign keys, or continue on error. Clone mode spins up a new database on the same local server and syncs straight into it.',
    bullets: [
      'Recreate schema with DDL on the target',
      'Continue on error to skip problem tables',
      'Clone mode creates a fresh local database',
    ],
    mockup: 'advanced',
  },
]
