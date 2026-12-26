import { RoleEnum } from '../../@features/auth/model/auth.model';
import { IMenu } from '../models/menu.model';

export const MENU: IMenu[] = [
  {
    label: 'Dashboard',
    active_icon: 'icons/menu/dashboard-active.svg',
    inactive_icon: 'icons/menu/dashboard-inactive.svg',
    route: 'dashboard',
    isActive: true,
    accessRole: [
      RoleEnum.DEAN,
      RoleEnum.HOD,
      RoleEnum.COURSE_ADVISOR,
      RoleEnum.COURSE_COORDINATOR,
      RoleEnum.LECTURER,
    ],
  },
  {
    label: 'Courses',
    active_icon: 'icons/menu/courses-active.svg',
    inactive_icon: 'icons/menu/courses-inactive.svg',
    route: 'courses',
    isActive: true,
    accessRole: [
      // RoleEnum.DEAN,
      // RoleEnum.HOD,
      // RoleEnum.COURSE_ADVISOR,
      // RoleEnum.COURSE_COORDINATOR,
      RoleEnum.LECTURER,
    ],
  },
  {
    label: 'My Result',
    active_icon: 'icons/menu/my-result-active.svg',
    inactive_icon: 'icons/menu/my-result-inactive.svg',
    route: 'my-result',
    isActive: true,
    accessRole: [
      // RoleEnum.DEAN,
      // RoleEnum.HOD,
      // RoleEnum.COURSE_ADVISOR,
      // RoleEnum.COURSE_COORDINATOR,
      RoleEnum.LECTURER,
    ],
  },
  {
    label: 'Result Management',
    active_icon: 'icons/menu/result-management-active.svg',
    inactive_icon: 'icons/menu/result-management-inactive.svg',
    route: 'result-management',
    isActive: true,
    accessRole: [
      RoleEnum.DEAN,
      RoleEnum.HOD,
      RoleEnum.COURSE_ADVISOR,
      RoleEnum.COURSE_COORDINATOR,
      RoleEnum.LECTURER,
    ],
  },
  {
    // The chain of command for official results (2026-11-13): the students'
    // HOD prepares a class's sheet, their Dean sends it to the DVC, and the
    // approved sheet comes back to the HOD and the Course Advisors.
    label: 'Semester Results',
    active_icon: 'icons/menu/result-chart-active.svg',
    inactive_icon: 'icons/menu/result-chart-inactive.svg',
    route: 'dvc-results',
    feature: 'management',
    isActive: true,
    accessRole: [RoleEnum.HOD, RoleEnum.DEAN, RoleEnum.COURSE_ADVISOR],
  },
  {
    // Result Correction (2026-12-09): a published score corrected by the
    // lecturer who uploaded it or the coordinator who handled it, up the
    // same chain. Kept apart from Result Management on purpose.
    label: 'Result Correction',
    active_icon: 'icons/menu/result-correction-active.svg',
    inactive_icon: 'icons/menu/result-correction-inactive.svg',
    route: 'result-corrections',
    feature: 'corrections',
    isActive: true,
    accessRole: [
      RoleEnum.DEAN,
      RoleEnum.HOD,
      RoleEnum.COURSE_ADVISOR,
      RoleEnum.COURSE_COORDINATOR,
      RoleEnum.LECTURER,
    ],
  },
  {
    label: 'Messages',
    active_icon: 'icons/menu/messages-active.svg',
    inactive_icon: 'icons/menu/messages-inactive.svg',
    route: 'messages',
    feature: 'messaging',
    isActive: true,
    // Everyone. Messaging is the one feature with no role boundary at the
    // door — who you may write TO is decided server-side, per conversation.
    accessRole: [
      RoleEnum.DEAN,
      RoleEnum.HOD,
      RoleEnum.COURSE_ADVISOR,
      RoleEnum.COURSE_COORDINATOR,
      RoleEnum.LECTURER,
    ],
  },
  {
    label: 'Students',
    active_icon: 'icons/menu/students-active.svg',
    inactive_icon: 'icons/menu/students-inactive.svg',
    route: 'students',
    isActive: true,
    accessRole: [
      // RoleEnum.DEAN,
      // RoleEnum.HOD,
      RoleEnum.COURSE_ADVISOR,
      // RoleEnum.COURSE_COORDINATOR,
      // RoleEnum.LECTURER,
    ],
  },
  {
    // A finished set's students who still owe courses — one list per set,
    // so a career's worth never crowds the set being advised now.
    label: 'Extra Year',
    active_icon: 'icons/menu/students-active.svg',
    inactive_icon: 'icons/menu/students-inactive.svg',
    route: 'extra-year',
    isActive: true,
    accessRole: [RoleEnum.COURSE_ADVISOR],
  },
  {
    label: 'Advised Sets',
    active_icon: 'icons/menu/history-active.svg',
    inactive_icon: 'icons/menu/history-inactive.svg',
    route: 'advised-sets',
    isActive: true,
    accessRole: [RoleEnum.COURSE_ADVISOR],
  },
  {
    // A Course Advisor's class results from before Acheva, 100 Level up to
    // the level the class is on now; the Head approves each sheet
    // (2026-12-26). One page for both: the office decides what it shows.
    label: 'Earlier Results',
    active_icon: 'icons/menu/my-result-active.svg',
    inactive_icon: 'icons/menu/my-result-inactive.svg',
    route: 'earlier-results',
    isActive: true,
    accessRole: [RoleEnum.COURSE_ADVISOR, RoleEnum.HOD],
  },
  {
    // Who has paid — the Head for the department, an advisor for their own
    // students, so they can remind those who have not (2026-11-09).
    label: 'School Fees',
    active_icon: 'icons/menu/payment-history-active.svg',
    inactive_icon: 'icons/menu/payment-history-inactive.svg',
    route: 'school-fees',
    feature: 'school-fees',
    isActive: true,
    accessRole: [RoleEnum.HOD, RoleEnum.COURSE_ADVISOR],
  },
  {
    label: 'Registration',
    active_icon: 'icons/menu/courses-active.svg',
    inactive_icon: 'icons/menu/courses-inactive.svg',
    route: 'registration',
    feature: 'registration',
    isActive: true,
    accessRole: [RoleEnum.COURSE_ADVISOR],
  },
  {
    label: 'Moderation',
    active_icon: 'icons/menu/result-chart-active.svg',
    inactive_icon: 'icons/menu/result-chart-inactive.svg',
    route: 'moderation',
    feature: 'moderation',
    isActive: true,
    accessRole: [
      RoleEnum.DEAN,
      RoleEnum.HOD,
      RoleEnum.COURSE_ADVISOR,
      RoleEnum.LECTURER,
    ],
  },
  {
    label: 'Transfers',
    active_icon: 'icons/menu/courses-active.svg',
    inactive_icon: 'icons/menu/courses-inactive.svg',
    route: 'transfers',
    feature: 'transfers',
    isActive: true,
    // A Course Advisor raises one and a Head approves it. Deans see the menu
    // entry because a Head's queue is a Dean's business too, and the page is
    // read-only for anyone who is not party to a request.
    accessRole: [RoleEnum.COURSE_ADVISOR, RoleEnum.HOD, RoleEnum.DEAN],
  },
  {
    label: 'History',
    active_icon: 'icons/menu/history-active.svg',
    inactive_icon: 'icons/menu/history-inactive.svg',
    route: 'history',
    isActive: true,
    // Every workflow role keeps a desk trail, so History is open to all five.
    accessRole: [
      RoleEnum.DEAN,
      RoleEnum.HOD,
      RoleEnum.COURSE_ADVISOR,
      RoleEnum.COURSE_COORDINATOR,
      RoleEnum.LECTURER,
    ],
  },
  {
    // The Head's department office (2026-12-13): the 1–7 people who run the
    // department's admin work from the management portal. Head only.
    label: 'Department Office',
    active_icon: 'icons/menu/students-active.svg',
    inactive_icon: 'icons/menu/students-inactive.svg',
    route: 'department-office',
    feature: 'old-results',
    isActive: true,
    accessRole: [RoleEnum.HOD],
  },
  {
    label: 'Dues Management',
    active_icon: 'icons/menu/dues-management-active.svg',
    inactive_icon: 'icons/menu/dues-management-inactive.svg',
    route: 'dues-management',
    feature: 'dues',
    isActive: true,
    // HOD only: it is their department's money, their roster and their
    // decision who to chase. A Dean seeing it would be reading another
    // office's collections.
    accessRole: [RoleEnum.HOD],
  },
  // {
  //   label: 'FAQ',
  //   active_icon: 'icons/menu/faq-inactive.svg',
  //   inactive_icon: 'icons/menu/faq-inactive.svg',
  //   route: 'faq',
  //   isActive: true,
  //   accessRole: [
  //     RoleEnum.DEAN,
  //     RoleEnum.HOD,
  //     RoleEnum.COURSE_ADVISOR,
  //     // RoleEnum.COURSE_COORDINATOR,
  //     // RoleEnum.LECTURER,
  //   ],
  // },
  // {
  //   label: 'Schedule',
  //   active_icon: '',
  //   inactive_icon: '',
  //   route: 'schedule',
  //   isActive: false,
  //   accessRole: [
  //     // RoleEnum.DEAN,
  //     // RoleEnum.HOD,
  //     // RoleEnum.COURSE_ADVISOR,
  //     // RoleEnum.COURSE_COORDINATOR,
  //     RoleEnum.LECTURER,
  //   ],
  // },
  // {
  //   label: 'Notifications',
  //   active_icon: 'icons/menu/notification-inactive.svg',
  //   inactive_icon: 'icons/menu/notification-inactive.svg',
  //   route: 'notifications',
  //   isActive: true,
  //   accessRole: [
  //     // RoleEnum.DEAN,
  //     // RoleEnum.HOD,
  //     // RoleEnum.COURSE_ADVISOR,
  //     RoleEnum.COURSE_COORDINATOR,
  //     RoleEnum.LECTURER,
  //   ],
  // },
  {
    label: 'Support',
    // There is only one support glyph in the catalogue; the active state is
    // carried by the highlighted pill behind it, as it was before this entry
    // was commented out.
    active_icon: 'icons/menu/support-inactive.svg',
    inactive_icon: 'icons/menu/support-inactive.svg',
    route: 'support',
    isActive: true,
    // Every role, without exception: the person who most needs to reach us is
    // whoever is stuck, and gating support by office is how a stuck user ends
    // up emailing a lecturer instead.
    accessRole: [
      RoleEnum.DEAN,
      RoleEnum.HOD,
      RoleEnum.COURSE_ADVISOR,
      RoleEnum.COURSE_COORDINATOR,
      RoleEnum.LECTURER,
    ],
  },
  {
    // The course coordinator's scoring patterns (2026-12-09). Their office
    // alone — not the same person working as Lecturer or Advisor.
    label: 'Settings',
    active_icon: 'icons/menu/settings-active.svg',
    inactive_icon: 'icons/menu/settings-inactive.svg',
    route: 'coordinator-settings',
    isActive: true,
    accessRole: [RoleEnum.COURSE_COORDINATOR],
  },
  {
    label: 'User Settings',
    active_icon: 'icons/menu/settings-active.svg',
    inactive_icon: 'icons/menu/settings-inactive.svg',
    route: 'user-settings',
    isActive: true,
    accessRole: [
      // RoleEnum.DEAN,
      RoleEnum.HOD,
      // RoleEnum.COURSE_ADVISOR,
      // RoleEnum.COURSE_COORDINATOR,
      // RoleEnum.LECTURER,
    ],
  },
];
