import { Routes } from '@angular/router';

import { correctionStartGuard } from './correction-start.guard';

/**
 * Result Correction (2026-12-09) — its own pages, apart from Result
 * Management: pick a published result, pick the student, correct the score,
 * send it up the chain.
 */
export const routes: Routes = [
  {
    path: '',
    data: { title: 'Result Correction' },
    loadComponent: () =>
      import('./pages/corrections-home/corrections-home.component').then(
        (m) => m.CorrectionsHomeComponent
      ),
  },
  {
    path: 'start',
    canActivate: [correctionStartGuard],
    data: {
      title: 'Start a correction',
      breadcrumbs: [
        { label: 'Result Correction', link: '/result-corrections' },
        { label: 'Start' },
      ],
    },
    loadComponent: () =>
      import('./pages/correction-start/correction-start.component').then(
        (m) => m.CorrectionStartComponent
      ),
  },
  {
    path: 'start/:resultId',
    canActivate: [correctionStartGuard],
    data: {
      title: 'Choose the student',
      breadcrumbs: [
        { label: 'Result Correction', link: '/result-corrections' },
        { label: 'Start', link: '/result-corrections/start' },
        { label: 'Student' },
      ],
    },
    loadComponent: () =>
      import('./pages/correction-students/correction-students.component').then(
        (m) => m.CorrectionStudentsComponent
      ),
  },
  /** Before `:id`, or "new" would be read as a correction id. */
  {
    path: 'new',
    canActivate: [correctionStartGuard],
    data: {
      title: 'Correct a score',
      breadcrumbs: [
        { label: 'Result Correction', link: '/result-corrections' },
        { label: 'New correction' },
      ],
    },
    loadComponent: () =>
      import('./pages/correction-editor/correction-editor.component').then(
        (m) => m.CorrectionEditorComponent
      ),
  },
  {
    path: ':id',
    data: {
      title: 'Result correction',
      breadcrumbs: [
        { label: 'Result Correction', link: '/result-corrections' },
        { label: 'Correction' },
      ],
    },
    loadComponent: () =>
      import('./pages/correction-editor/correction-editor.component').then(
        (m) => m.CorrectionEditorComponent
      ),
  },
];
