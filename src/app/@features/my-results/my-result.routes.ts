import { Routes } from '@angular/router';
import { officeGuard } from '../../@core/guards/role.guard';
import { RoleEnum } from '../auth/model/auth.model';
import { PendingChangesGuard } from '../../@core/guards/pending-changes.guard';

export const routes: Routes = [
  {
    path: '',
    canActivate: [officeGuard(RoleEnum.LECTURER)],
    data: {
      title: 'My Result',
    },
    loadComponent: () =>
      import('./pages/my-results/my-results.component').then(
        (m) => m.MyResultsComponent
      ),
  },
  {
    path: 'upload-result',
    // A Course Advisor fills in an imported past result here.
    canActivate: [officeGuard(RoleEnum.LECTURER, RoleEnum.COURSE_ADVISOR)],
    data: {
      title: 'Upload Result',
    },
    canDeactivate: [PendingChangesGuard],
    loadComponent: () =>
      import('./pages/result-upload/result-upload.component').then(
        (m) => m.ResultUploadComponent
      ),
  },
];
