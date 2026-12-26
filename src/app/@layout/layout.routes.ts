import { Routes } from '@angular/router';
import { LayoutComponent } from './layout.component';
import { menuAccessGuard } from '../@core/guards/menu-access.guard';
import { scoringPatternGuard } from '../@core/guards/scoring-pattern.guard';
import { featureGuard } from '../@core/guards/feature.guard';

export const routes: Routes = [
  {
    path: '',
    component: LayoutComponent,
    // A coordinator sets their courses' scoring patterns first (2026-12-09).
    canActivateChild: [scoringPatternGuard],
    children: [
      {
        path: '',
        pathMatch: 'full',
        redirectTo: '/dashboard',
      },
      {
        path: 'dashboard',
        data: {
          title: 'Dashboard',
        },
        loadComponent: () =>
          import('../@features/dashboard/dashboard.component').then(
            (m) => m.DashboardComponent
          ),
      },
      {
        // Who may open each page is in its own routes file.
        path: 'courses',
        loadChildren: () =>
          import('../@features/courses/course.routes').then((m) => m.routes),
      },
      {
        // Who may open each page is in its own routes file.
        path: 'my-result',
        loadChildren: () =>
          import('../@features/my-results/my-result.routes').then(
            (m) => m.routes
          ),
      },
      {
        path: 'result-management',
        canActivate: [menuAccessGuard],
        loadChildren: () =>
          import(
            '../@features/result-management/result-management.routes'
          ).then((m) => m.routes),
      },
      // `/schedule` is not routed: the page is an unbuilt stub and not in the
      // menu. The pages without a guard here (dashboard, notifications,
      // support, profile) belong to every staff office.
      {
        path: 'notifications',
        data: {
          title: 'Notifications',
        },
        loadComponent: () =>
          import('../@features/notifications/notifications.component').then(
            (m) => m.NotificationsComponent
          ),
      },
      {
        path: 'support',
        data: {
          title: 'Support & Help',
          // A chat that scrolls internally, like /messages.
          fullBleed: true,
        },
        loadComponent: () =>
          import('../@features/support/support.component').then(
            (m) => m.SupportComponent
          ),
      },
      {
        path: 'coordinator-settings',
        canActivate: [menuAccessGuard],
        data: {
          title: 'Settings',
        },
        loadComponent: () =>
          import(
            '../@features/coordinator-settings/pages/coordinator-settings/coordinator-settings.component'
          ).then((m) => m.CoordinatorSettingsComponent),
      },
      {
        path: 'user-settings',
        canActivate: [menuAccessGuard],
        data: {
          title: 'User Settings',
        },
        loadChildren: () =>
          import('../@features/user-settings/user-settings.routes').then(
            (m) => m.routes
          ),
      },
      {
        path: 'messages',
        canActivate: [featureGuard],
        data: {
          title: 'Messages',
          feature: 'messaging',
          // The chat owns its viewport: two panes that scroll internally, with
          // no shell padding around them. See `LayoutComponent.fullBleed`.
          fullBleed: true,
        },
        loadComponent: () =>
          import(
            '../@features/messaging/pages/messages/messages.component'
          ).then((m) => m.MessagesComponent),
      },
      {
        // Every member of staff — opened from the name at the top right.
        path: 'profile',
        data: {
          title: 'My profile',
        },
        loadComponent: () =>
          import('../@features/profile/pages/profile/profile.component').then(
            (m) => m.ProfileComponent
          ),
      },
      {
        path: 'history',
        canActivate: [menuAccessGuard],
        data: {
          title: 'History',
        },
        loadComponent: () =>
          import('../@features/history/pages/history/history.component').then(
            (m) => m.HistoryComponent
          ),
      },
      {
        path: 'students',
        canActivate: [menuAccessGuard],
        data: {
          title: 'Students',
        },
        loadChildren: () =>
          import('../@features/students/students.routes').then((m) => m.routes),
      },
      {
        path: 'extra-year',
        canActivate: [menuAccessGuard],
        data: {
          title: 'Extra Year',
        },
        loadComponent: () =>
          import(
            '../@features/advising/pages/extra-year/extra-year.component'
          ).then((m) => m.ExtraYearComponent),
      },
      {
        path: 'school-fees',
        canActivate: [menuAccessGuard],
        data: {
          title: 'School Fees',
        },
        loadComponent: () =>
          import('../@features/school-fees/pages/school-fees.component').then(
            (m) => m.SchoolFeesComponent
          ),
      },
      {
        path: 'department-office',
        canActivate: [menuAccessGuard],
        data: {
          title: 'Department Office',
        },
        loadChildren: () =>
          import(
            '../@features/department-office/department-office.routes'
          ).then((m) => m.routes),
      },
      {
        path: 'earlier-results',
        canActivate: [menuAccessGuard],
        data: {
          title: 'Earlier Results',
        },
        loadChildren: () =>
          import('../@features/earlier-results/earlier-results.routes').then(
            (m) => m.routes
          ),
      },
      {
        path: 'advised-sets',
        canActivate: [menuAccessGuard],
        data: {
          title: 'Previously Advised Sets',
        },
        loadComponent: () =>
          import(
            '../@features/advising/pages/advised-sets/advised-sets.component'
          ).then((m) => m.AdvisedSetsComponent),
      },
      {
        path: 'registration',
        canActivate: [menuAccessGuard],
        data: {
          title: 'Course Registration',
        },
        loadChildren: () =>
          import('../@features/registration/registration.routes').then(
            (m) => m.routes
          ),
      },
      {
        path: 'moderation',
        canActivate: [menuAccessGuard],
        data: {
          title: 'Moderation',
          feature: 'moderation',
        },
        loadChildren: () =>
          import('../@features/moderation/moderation.routes').then(
            (m) => m.routes
          ),
      },
      {
        // Corrections to published scores (2026-12-09) — its own pages,
        // never Result Management's.
        path: 'result-corrections',
        canActivate: [menuAccessGuard],
        data: {
          title: 'Result Correction',
        },
        loadChildren: () =>
          import(
            '../@features/result-corrections/result-corrections.routes'
          ).then((m) => m.routes),
      },
      {
        // Published results on their way to the DVC, and back as the
        // official record (2026-11-13).
        path: 'dvc-results',
        canActivate: [menuAccessGuard],
        data: {
          title: 'Semester Results',
        },
        loadChildren: () =>
          import('../@features/dvc-results/dvc-results.routes').then(
            (m) => m.routes
          ),
      },
      {
        path: 'transfers',
        canActivate: [menuAccessGuard],
        data: {
          title: 'Department Transfers',
        },
        loadChildren: () =>
          import('../@features/transfers/transfers.routes').then(
            (m) => m.routes
          ),
      },
      {
        path: 'dues-management',
        canActivate: [menuAccessGuard],
        data: {
          title: 'Dues Management',
        },
        loadComponent: () =>
          import(
            '../@features/dues-management/pages/dues-management/dues-management.component'
          ).then((m) => m.DuesManagementComponent),
      },
    ],
  },
];
