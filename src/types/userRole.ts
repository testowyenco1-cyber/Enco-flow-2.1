import type { UserRoleId } from '../../shared/types/auth';

export {
  USER_PROFILES,
  USER_PROFILES_LIST,
  canEditItemType,
  getItemPermissionHint,
  normalizePermissionItemType,
  type StandardPermissionItemType,
  type UserRoleProfile,
} from '../../shared/rbac/permissions';

export type { UserRoleId } from '../../shared/types/auth';

export function hasPasswordProtection(roleId: UserRoleId): boolean {
  return roleId !== 'ogolny';
}

export function verifyUserPassword(_roleId: UserRoleId, _passwordAttempt: string): boolean {
  return false;
}
