import { Routes } from '@angular/router';

/**
 * Earlier results (2026-12-26). One address for both offices, because the
 * emails and the bell link to `/earlier-results/sheets/:id` for each: a
 * Course Advisor gets their class and its sheets, the Head the sheets sent
 * for approval.
 */
export const routes: Routes = [
  {
    path: '',
    data: { title: 'Earlier Results' },
    loadComponent: () =>
      import('./pages/earlier-results/earlier-results.component').then(
        (m) => m.EarlierResultsComponent
      ),
  },
  {
    path: 'sheets/:id',
    data: {
      title: 'Earlier result sheet',
      breadcrumbs: [
        { label: 'Earlier Results', link: '/earlier-results' },
        { label: 'Sheet' },
      ],
    },
    loadComponent: () =>
      import('./pages/earlier-sheet/earlier-sheet.component').then(
        (m) => m.EarlierSheetComponent
      ),
  },
];
