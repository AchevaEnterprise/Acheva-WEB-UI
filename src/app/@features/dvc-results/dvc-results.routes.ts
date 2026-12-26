import { Routes } from '@angular/router';
import { officeGuard } from '../../@core/guards/role.guard';
import { RoleEnum } from '../auth/model/auth.model';

export const routes: Routes = [
  {
    path: '',
    data: { title: 'Semester Results' },
    loadComponent: () =>
      import('./pages/dvc-results/dvc-results.component').then(
        (m) => m.DvcResultsComponent
      ),
  },
  /** Before `:id`, or "prepare" would be read as a sheet id. */
  {
    path: 'prepare',
    canActivate: [officeGuard(RoleEnum.HOD)],
    data: {
      title: 'Prepare a sheet',
      breadcrumbs: [
        { label: 'Semester Results', link: '/dvc-results' },
        { label: 'Prepare' },
      ],
    },
    loadComponent: () =>
      import('./pages/dvc-prepare/dvc-prepare.component').then(
        (m) => m.DvcPrepareComponent
      ),
  },
  {
    path: ':id',
    data: {
      title: 'Result sheet',
      breadcrumbs: [
        { label: 'Semester Results', link: '/dvc-results' },
        { label: 'Sheet' },
      ],
    },
    loadComponent: () =>
      import('./pages/dvc-result-detail/dvc-result-detail.component').then(
        (m) => m.DvcResultDetailComponent
      ),
  },
];
