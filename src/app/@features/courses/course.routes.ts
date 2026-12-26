import { Routes } from '@angular/router';
import { officeGuard } from '../../@core/guards/role.guard';
import { RoleEnum } from '../auth/model/auth.model';

export const routes: Routes = [
  {
    path: '',
    canActivate: [officeGuard(RoleEnum.LECTURER)],
    data: {
      title: 'Courses',
    },
    loadComponent: () =>
      import('./pages/courses/courses.component').then(
        (m) => m.CoursesComponent
      ),
  },
  {
    path: 'details',
    // A Course Advisor starts the import of a past result from here.
    canActivate: [officeGuard(RoleEnum.LECTURER, RoleEnum.COURSE_ADVISOR)],
    data: {
      title: 'Course Details',
    },
    loadComponent: () =>
      import('./pages/course-details/course-details.component').then(
        (m) => m.CourseDetailsComponent
      ),
  },
];
