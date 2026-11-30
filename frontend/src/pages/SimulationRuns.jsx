import { useEffect, useState } from 'react';
import PageHeader from '../components/PageHeader.jsx';
import { callBackend } from '../services/backend.js';
import './SimulationRuns.css';

const STATUS_LABELS = {
  ready: 'Ready',
  processing: 'Processing',
  failed: 'Failed',
};

function formatStatus(status) {
  if (!status) return '—';
  return STATUS_LABELS[status] || status;
}

function formatImportedDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatMonth(value) {
  if (typeof value !== 'string') return null;
  const [year, month] = value.slice(0, 7).split('-').map(Number);
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) return null;
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function formatDateRange(run) {
  const start = formatMonth(run.catalogSummary?.startDate);
  const end = formatMonth(run.catalogSummary?.endDate);
  return start && end ? `${start} – ${end}` : '—';
}

function SimulationRuns() {
  const [runsRequest, setRunsRequest] = useState({ status: 'loading', runs: [] });
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [search, setSearch] = useState('');
  const [sortOrder, setSortOrder] = useState('asc');
  const [statusFilter, setStatusFilter] = useState('all');
  const [selectedRunId, setSelectedRunId] = useState(null);
  const [detailsRequest, setDetailsRequest] = useState({ status: 'idle' });

  useEffect(() => {
    let current = true;
    setRunsRequest({ status: 'loading', runs: [] });
    callBackend('list_runs').then(
      runs => {
        if (current) setRunsRequest({ status: 'ready', runs: Array.isArray(runs) ? runs : [] });
      },
      error => {
        if (current) setRunsRequest({ status: 'error', error, runs: [] });
      },
    );
    return () => { current = false; };
  }, [loadAttempt]);

  useEffect(() => {
    if (!selectedRunId) {
      setDetailsRequest({ status: 'idle' });
      return undefined;
    }

    let current = true;
    setDetailsRequest({ status: 'loading' });
    callBackend('get_run', { runId: selectedRunId }).then(
      run => {
        if (current) setDetailsRequest({ status: 'ready', run });
      },
      error => {
        if (current) setDetailsRequest({ status: 'error', error });
      },
    );
    return () => { current = false; };
  }, [selectedRunId]);

  const runs = runsRequest.runs;
  const searchText = search.trim().toLowerCase();
  const statuses = [...new Set(runs.map(run => run.status).filter(Boolean))]
    .sort((a, b) => formatStatus(a).localeCompare(formatStatus(b)));
  const displayedRuns = runs
    .filter(run => String(run.name || '').toLowerCase().includes(searchText))
    .filter(run => statusFilter === 'all' || run.status === statusFilter)
    .toSorted((a, b) => {
      const comparison = String(a.name || '').localeCompare(String(b.name || ''), undefined, { sensitivity: 'base' });
      return sortOrder === 'asc' ? comparison : -comparison;
    });
  const selectedRun = detailsRequest.status === 'ready'
    && detailsRequest.run?.id === selectedRunId
    ? detailsRequest.run
    : null;

  return (
    <main className="simulation-runs" aria-labelledby="simulation-runs-title">
      <PageHeader id="simulation-runs-title" title="Simulation Runs" />
      <div className="simulation-runs-content">
        <p className="simulation-runs-subtitle">Saved runs remain separate and linked to their source files</p>

        {runsRequest.status === 'loading' && (
          <p className="simulation-runs-state" role="status">Loading saved runs…</p>
        )}
        {runsRequest.status === 'error' && (
          <div className="simulation-runs-state simulation-runs-state--error" role="alert">
            <p>{runsRequest.error?.message || 'Unable to reach the database. Please try again.'}</p>
            <button type="button" onClick={() => setLoadAttempt(attempt => attempt + 1)}>
              Try again
            </button>
          </div>
        )}

        <div className="simulation-runs-controls">
          <div className="simulation-runs-search">
            <label htmlFor="run-search">Search runs</label>
            <input
              id="run-search"
              type="search"
              placeholder="Search runs by name"
              value={search}
              onChange={event => setSearch(event.target.value)}
            />
          </div>

          <div className="simulation-runs-filter">
            <label htmlFor="run-status">Status</label>
            <select
              id="run-status"
              value={statusFilter}
              onChange={event => setStatusFilter(event.target.value)}
            >
              <option value="all">All statuses</option>
              {statuses.map(status => <option key={status} value={status}>{formatStatus(status)}</option>)}
            </select>
          </div>

          <div className="simulation-runs-sort">
            <label htmlFor="run-sort">Sort by</label>
            <select
              id="run-sort"
              value={sortOrder}
              onChange={event => setSortOrder(event.target.value)}
            >
              <option value="asc">Name: A–Z</option>
              <option value="desc">Name: Z–A</option>
            </select>
          </div>
        </div>

        <div className={`simulation-runs-layout${selectedRunId ? ' simulation-runs-layout--details-open' : ''}`}>
          <div className="simulation-runs-table-wrap" role="region" aria-label="Saved simulation runs" tabIndex={0}>
            <table className="simulation-runs-table">
              <caption>Saved simulation runs</caption>
              <thead>
                <tr>
                  <th scope="col">Run</th>
                  <th scope="col">Source</th>
                  <th scope="col">Imported</th>
                  <th scope="col">Date range</th>
                  <th scope="col">Series</th>
                  <th scope="col">Status</th>
                  <th scope="col"><span className="simulation-runs-visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {runsRequest.status === 'ready' && displayedRuns.map(run => (
                  <tr key={run.id}>
                    <th scope="row">{run.name}</th>
                    <td>{run.source || '—'}</td>
                    <td>{formatImportedDate(run.importedAt)}</td>
                    <td>{formatDateRange(run)}</td>
                    <td>{run.catalogSummary?.seriesCount ?? '—'}</td>
                    <td>{formatStatus(run.status)}</td>
                    <td className="simulation-runs-action-cell">
                      <button
                        type="button"
                        className="simulation-runs-details-trigger"
                        aria-label={`View details for ${run.name}`}
                        aria-pressed={selectedRunId === run.id}
                        onClick={() => setSelectedRunId(run.id)}
                      >
                        View Details
                      </button>
                    </td>
                  </tr>
                ))}
                {runsRequest.status === 'ready' && displayedRuns.length === 0 && (
                  <tr>
                    <td colSpan={7}><span role="status">No matching runs found.</span></td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {selectedRunId && (
            <aside className="simulation-runs-details" aria-labelledby="run-details-title">
              <div className="simulation-runs-details-heading">
                <h2 id="run-details-title">Run details</h2>
                <button
                  type="button"
                  className="simulation-runs-details-close"
                  onClick={() => setSelectedRunId(null)}
                  aria-label="Close run details"
                >
                  <span aria-hidden="true">×</span>
                </button>
              </div>
              {detailsRequest.status === 'loading' && (
                <p role="status">Loading run details…</p>
              )}
              {detailsRequest.status === 'error' && (
                <p className="simulation-runs-details-error" role="alert">
                  {detailsRequest.error?.message || 'Unable to load this run. Please try again.'}
                </p>
              )}
              {selectedRun && (
                <dl className="simulation-runs-details-list">
                  <div><dt>Run ID</dt><dd>{selectedRun.id}</dd></div>
                  <div><dt>Name</dt><dd>{selectedRun.name}</dd></div>
                  <div><dt>Source file</dt><dd>{selectedRun.source || '—'}</dd></div>
                  <div><dt>Imported date</dt><dd>{formatImportedDate(selectedRun.importedAt)}</dd></div>
                  <div><dt>Date range</dt><dd>{formatDateRange(selectedRun)}</dd></div>
                  <div><dt>Series count</dt><dd>{selectedRun.catalogSummary?.seriesCount ?? '—'}</dd></div>
                  <div><dt>Status</dt><dd>{formatStatus(selectedRun.status)}</dd></div>
                </dl>
              )}
            </aside>
          )}
        </div>
      </div>
    </main>
  );
}

export default SimulationRuns;
