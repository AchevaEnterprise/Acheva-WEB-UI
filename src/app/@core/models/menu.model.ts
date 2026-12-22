import { RoleEnum } from '../../@features/auth/model/auth.model';
import { FeatureKey } from '../features/feature-catalogue';

export interface IMenu {
  label: string;
  active_icon: string;
  inactive_icon: string;
  route: string;
  isActive: boolean;
  accessRole: RoleEnum[];
  /**
   * The switchable feature the page belongs to (white-label §7): off at the
   * university, the item is not shown and `menuAccessGuard` closes the page.
   */
  feature?: FeatureKey;
}
