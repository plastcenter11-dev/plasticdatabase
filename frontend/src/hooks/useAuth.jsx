import { createContext, useContext, useState } from 'react';
import { sessionGet, sessionSave, sessionClear } from '../utils/session';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => {
    const saved = sessionGet('user');
    return saved ? JSON.parse(saved) : null;
  });

  const login = (userData, token) => {
    sessionSave(token, userData);
    setUser(userData);
  };

  const logout = () => {
    sessionClear();
    setUser(null);
  };

  const isAdmin = () => user?.role === 'admin';
  // an admin account can have some powers taken away (users, wipe, backup, closing years...): see UsersPage
  const hasPower = (power) => user?.role === 'admin' && !(Array.isArray(user.permissions?.admin_deny) && user.permissions.admin_deny.includes(power));

  const ALWAYS_VIEWABLE_MODULES = new Set(['items', 'customers', 'suppliers', 'warehouses']);

  const can = (module, action) => {
    if (user?.role === 'admin') return true;
    if (action === 'view' && ALWAYS_VIEWABLE_MODULES.has(module)) return true;
    const perms = user?.permissions?.[module];
    return Array.isArray(perms) && perms.includes(action);
  };

  return (
    <AuthContext.Provider value={{ user, login, logout, isAdmin, hasPower, can }}>
      {children}
    </AuthContext.Provider>
  );
}

export const useAuth = () => useContext(AuthContext);
