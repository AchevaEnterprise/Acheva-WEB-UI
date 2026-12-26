import { Routes } from '@angular/router';
import { featureGuard } from '../../@core/guards/feature.guard';

export const routes: Routes = [
  {
    path: '',
    data: {
      title: 'Students',
    },
    loadComponent: () =>
      import('./pages/students/students.component').then(
        (m) => m.StudentsComponent
      ),
  },
  {
    path: ':regNo/carryovers',
    data: {
      title: 'Carryovers',
      breadcrumbs: [
        { label: 'Students', link: '/students' },
        { label: 'Profile', link: '/students/:regNo' },
        { label: 'Carryovers' },
      ],
    },
    loadComponent: () =>
      import('./pages/student-carryovers/student-carryovers.component').then(
        (m) => m.StudentCarryoversComponent
      ),
  },
  {
    path: ':regNo/courses',
    canActivate: [featureGuard],
    data: {
      title: 'Registered Courses',
      feature: 'registration',
      breadcrumbs: [
        { label: 'Students', link: '/students' },
        { label: 'Profile', link: '/students/:regNo' },
        { label: 'Registered Courses' },
      ],
    },
    loadComponent: () =>
      import('./pages/student-courses/student-courses.component').then(
        (m) => m.StudentCoursesComponent
      ),
  },
  {
    path: ':regNo/moderate/:courseId',
    canActivate: [featureGuard],
    data: {
      title: 'Moderation',
      feature: 'moderation',
      breadcrumbs: [
        { label: 'Students', link: '/students' },
        { label: 'Profile', link: '/students/:regNo' },
        { label: 'Carryovers', link: '/students/:regNo/carryovers' },
        { label: 'Moderation' },
      ],
    },
    loadComponent: () =>
      import('./pages/create-moderation/create-moderation.component').then(
        (m) => m.CreateModerationComponent
      ),
  },
  {
    path: ':regNo/result',
    data: {
      title: 'Student Result',
      breadcrumbs: [
        { label: 'Students', link: '/students' },
        { label: 'Profile', link: '/students/:regNo' },
        { label: 'Student Result' },
      ],
    },
    loadComponent: () =>
      import('./pages/student-result/student-result.component').then(
        (m) => m.StudentResultComponent
      ),
  },
  {
    path: ':regNo',
    data: {
      title: 'Profile',
      breadcrumbs: [
        { label: 'Students', link: '/students' },
        { label: 'Profile' },
      ],
    },
    loadComponent: () =>
      import('./pages/student-profile/student-profile.component').then(
        (m) => m.StudentProfileComponent
      ),
  },
];
