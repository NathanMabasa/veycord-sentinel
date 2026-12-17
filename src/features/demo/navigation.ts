export const pageInfo = {
  Overview: { slug: 'overview', label: 'Website overview', description: 'Understand what may need attention' },
  Explore: { slug: 'events', label: 'Activity examples', description: 'Search sample activity and see what happened' },
  Alerts: { slug: 'alerts', label: 'Things to review', description: 'Review activity that may need attention' },
  Cases: { slug: 'cases', label: 'Review notes', description: 'Save what you checked and what you learned' },
  Guide: { slug: 'guide', label: 'Website security basics', description: 'Learn practical web app security in plain English' },
  Detections: { slug: 'detections', label: 'Security checks', description: 'See what each example check looks for' },
  Sources: { slug: 'sources', label: 'Sample data', description: 'See where the example records came from' },
  Settings: { slug: 'settings', label: 'Settings', description: 'Change workspace, appearance and demo preferences' },
} as const;

export type Page = keyof typeof pageInfo;
export const navigationGroups: { label: string; pages: Page[] }[] = [
  { label: 'Learn & check', pages: ['Overview', 'Guide'] },
  { label: 'Example activity', pages: ['Explore', 'Alerts', 'Cases'] },
  { label: 'Reference & settings', pages: ['Detections', 'Sources', 'Settings'] },
];

export function pageFromQuery(value: string | null): Page {
  // Preserve readable aliases without allowing a caller to select arbitrary components.
  if (value === 'reports') return 'Guide';
  if (value === 'explore') return 'Explore';
  return (Object.keys(pageInfo) as Page[]).find(page => pageInfo[page].slug === value) ?? 'Overview';
}

export function demoHref(page: Page): string {
  return page === 'Overview' ? '/demo' : '/demo?view=' + pageInfo[page].slug;
}
