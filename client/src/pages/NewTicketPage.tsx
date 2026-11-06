import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, errorMessage } from '../api';
import { ErrorBanner, Field } from '../components/ui';
import { CATEGORIES, PRIORITIES, type TicketDetail } from '../types';
import { CATEGORY_LABELS, PRIORITY_LABELS } from '../types';

export default function NewTicketPage() {
  const navigate = useNavigate();
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [category, setCategory] = useState('other');
  const [priority, setPriority] = useState('normal');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const ticket = await api.post<TicketDetail>('/api/tickets', {
        subject: subject.trim(),
        body: body.trim(),
        category,
        priority
      });
      navigate(`/tickets/${ticket.id}`, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>New ticket</h1>
          <p className="muted">Describe the problem and the support team will pick it up.</p>
        </div>
      </div>
      <ErrorBanner message={error} onDismiss={() => setError('')} />
      <div className="card">
        <form onSubmit={onSubmit} noValidate>
          <Field label="Subject" htmlFor="nt-subject" required hint="One line describing the issue">
            <input
              id="nt-subject"
              name="subject"
              required
              minLength={3}
              maxLength={160}
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
            />
          </Field>
          <div className="form-grid">
            <Field label="Category" htmlFor="nt-category">
              <select id="nt-category" name="category" value={category} onChange={(e) => setCategory(e.target.value)}>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {CATEGORY_LABELS[c]}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Priority" htmlFor="nt-priority">
              <select id="nt-priority" name="priority" value={priority} onChange={(e) => setPriority(e.target.value)}>
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {PRIORITY_LABELS[p]}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Description" htmlFor="nt-body" required hint="What happened, what you expected, steps to reproduce">
            <textarea
              id="nt-body"
              name="body"
              rows={7}
              required
              minLength={3}
              maxLength={8000}
              value={body}
              onChange={(e) => setBody(e.target.value)}
            />
          </Field>
          <div className="form-actions">
            <button type="button" className="btn btn-ghost" onClick={() => navigate('/tickets')} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Submitting…' : 'Open ticket'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
