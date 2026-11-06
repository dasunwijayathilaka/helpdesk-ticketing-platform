export type Role = 'admin' | 'agent' | 'customer';

export interface SafeUser {
  id: string;
  email: string;
  displayName: string;
  role: Role;
}
