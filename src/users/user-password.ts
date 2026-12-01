import { hash } from 'bcrypt';

export function hashUserPassword(password: string): Promise<string> {
  return hash(password, 12);
}
