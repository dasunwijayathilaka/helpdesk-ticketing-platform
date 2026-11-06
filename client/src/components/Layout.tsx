import { useState, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { useAuth } from '../auth';

export default function Layout({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);
  const role = user!.role;

  const close = () => setOpen(false);

  return (
    <div className="app-shell">
      <header className="topbar">
        <button
          className="menu-toggle"
          aria-label={open ? 'Close navigation' : 'Open navigation'}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          ☰
        </button>
        <span className="brand">
          <span className="brand-mark">H</span> Help Desk
        </span>
        <div className="topbar-user">
          <span className="user-meta">
            {user!.displayName} <span className="role-pill">{user!.role}</span>
          </span>
          <button className="btn btn-ghost btn-sm" onClick={() => void logout()}>
            Sign out
          </button>
        </div>
      </header>

      <div className="shell-body">
        <nav className={`sidebar ${open ? 'open' : ''}`} aria-label="Primary">
          <NavLink to="/" end className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={close}>
            Dashboard
          </NavLink>
          <NavLink to="/tickets" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={close}>
            Tickets
          </NavLink>
          {role === 'admin' && (
            <NavLink to="/users" className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`} onClick={close}>
              Users
            </NavLink>
          )}
          <div className="sidebar-foot">Portfolio project 7</div>
        </nav>
        <main className="content" id="main">
          {children}
        </main>
      </div>
    </div>
  );
}
