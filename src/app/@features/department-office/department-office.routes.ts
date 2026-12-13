import { Routes } from '@angular/router';

export const routes: Routes = [
  {
    path: '',
    data: { title: 'Department Office' },
    loadComponent: () =>
      import('./pages/department-office/department-office.component').then(
        (m) => m.DepartmentOfficeComponent
      ),
  },
  {
    // An old result sheet the office sent the Head (2026-12-13).
    path: 'sheets/:id',
    data: {
      title: 'Old result sheet',
      breadcrumbs: [
        { label: 'Department Office', link: '/department-office' },
        { label: 'Old result sheet' },
      ],
    },
    loadComponent: () =>
      import('./pages/archive-review/archive-review.component').then(
        (m) => m.ArchiveReviewComponent
      ),
  },
];
