import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { EmptyState, ErrorBanner, Field, LoadingBlock, Modal, SuccessBanner } from '../components/ui';
import type { Role, User } from '../types';

const ROLES: Role[] = ['admin', 'agent', 'customer'];

interface Draft {
  id?: string;
  email: string;
  displayName: string;
  role: Role;
  password: string;
  isActive: boolean;
}

const EMPTY: Draft = { email: '', displayName: '', role: 'customer', password: '', isActive: true };

export default function UsersPage() {
  const { user: me } = useAuth();
  const [rows, setRows] = useState<User[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setRows(await api.get<User[]>('/api/auth/users'));
    } catch (e) {
      setError(errorMessage(e));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!draft) return;
    setBusy(true);
    setError('');
    try {
      if (draft.id) {
        const body: Record<string, unknown> = {
          displayName: draft.displayName,
          role: draft.role,
          isActive: draft.isActive
        };
        if (draft.password) body.password = draft.password;
        await api.patch(`/api/auth/users/${draft.id}`, body);
        setNotice('User updated.');
      } else {
        await api.post('/api/auth/users', {
          email: draft.email.trim(),
          displayName: draft.displayName,
          role: draft.role,
          password: draft.password
        });
        setNotice('User created.');
      }
      setDraft(null);
      await load();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (!rows) return <LoadingBlock label="Loading users" />;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>Users</h1>
          <p className="muted">Create accounts and manage roles for agents and customers.</p>
        </div>
        <div className="table-actions">
          <button className="btn btn-primary" id="btn-new-user" onClick={() => setDraft({ ...EMPTY })}>
            + New user
          </button>
        </div>
      </div>
      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <SuccessBanner message={notice} onDismiss={() => setNotice('')} />

      <div className="card">
        {rows.length === 0 ? (
          <EmptyState title="No users" hint="Create the first account to get started." />
        ) : (
          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Email</th>
                  <th>Role</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((u) => (
                  <tr key={u.id}>
                    <td className="cell-title">{u.displayName}</td>
                    <td>{u.email}</td>
                    <td>
                      <span className="badge badge-info">{u.role}</span>
                    </td>
                    <td>
                      {u.isActive === false ? (
                        <span className="badge badge-muted">deactivated</span>
                      ) : (
                        <span className="badge badge-success">active</span>
                      )}
                    </td>
                    <td className="row-actions">
                      <button
                        className="btn btn-ghost btn-sm"
                        data-user={u.email}
                        disabled={u.id === me!.id}
                        title={u.id === me!.id ? 'You cannot edit your own account here' : undefined}
                        onClick={() =>
                          setDraft({
                            id: u.id,
                            email: u.email,
                            displayName: u.displayName,
                            role: u.role,
                            password: '',
                            isActive: u.isActive !== false
                          })
                        }
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {draft && (
        <Modal title={draft.id ? `Edit ${draft.displayName}` : 'New user'} onClose={() => setDraft(null)}>
          <form onSubmit={save} noValidate>
            {!draft.id && (
              <Field label="Email" htmlFor="u-email" required>
                <input
                  id="u-email"
                  type="email"
                  required
                  value={draft.email}
                  onChange={(e) => setDraft({ ...draft, email: e.target.value })}
                />
              </Field>
            )}
            <Field label="Display name" htmlFor="u-name" required>
              <input
                id="u-name"
                required
                minLength={2}
                value={draft.displayName}
                onChange={(e) => setDraft({ ...draft, displayName: e.target.value })}
              />
            </Field>
            <Field label="Role" htmlFor="u-role" hint={draft.role === 'customer' ? 'Customers can open and reply to their own tickets.' : 'Agents and admins work the whole queue.'}>
              <select id="u-role" value={draft.role} onChange={(e) => setDraft({ ...draft, role: e.target.value as Role })}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </Field>
            <Field
              label={draft.id ? 'New password (optional)' : 'Password'}
              htmlFor="u-password"
              required={!draft.id}
              hint={draft.id ? 'Leave blank to keep the current password' : 'At least 8 characters'}
            >
              <input
                id="u-password"
                type="password"
                required={!draft.id}
                minLength={8}
                value={draft.password}
                onChange={(e) => setDraft({ ...draft, password: e.target.value })}
              />
            </Field>
            {draft.id && (
              <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
                <input
                  id="u-active"
                  type="checkbox"
                  checked={draft.isActive}
                  onChange={(e) => setDraft({ ...draft, isActive: e.target.checked })}
                />
                Account active (unchecking signs the user out everywhere)
              </label>
            )}
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setDraft(null)} disabled={busy}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" id="btn-save-user" disabled={busy}>
                {busy ? 'Saving…' : draft.id ? 'Save changes' : 'Create user'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
