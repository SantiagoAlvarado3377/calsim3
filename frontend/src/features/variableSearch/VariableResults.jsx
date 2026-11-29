import { formatMonth } from './formatMonth.js';
import { PAGE_SIZES } from './searchVariables.js';
import { useId } from 'react';

// With a water year type chosen, the date column counts the years of that type instead.
function dateColumn(variable, waterYearType, years) {
  if (!waterYearType) return `${formatMonth(variable.startMonth)} – ${formatMonth(variable.endMonth)}`;
  return `${years.length} ${waterYearType} water ${years.length === 1 ? 'year' : 'years'}`;
}

const columns = [
  { field: 'identifier', label: 'Identifier' },
  { field: 'description', label: 'Description' },
  { field: 'location', label: 'Location' },
  { field: 'componentType', label: 'Component Type' },
  { field: 'units', label: 'Units' },
  { field: 'interval', label: 'Interval' },
  { field: 'dateRange', label: 'Date range' },
];

function VariableResults({ variables, sort, onSort, waterYearType, yearsById, onViewChart, selectedVariableId, onSelectVariable }) {
  const tableId = useId();
  return (
    <div className="variable-search-table-scroll" role="region" aria-label="Variable results table" tabIndex={0}>
      <table>
        <caption>
          Variable search results
          {waterYearType && <span className="variable-search-sort-note" id="variable-date-sort-note">Date range sorting uses full date coverage, even when water year counts are shown.</span>}
        </caption>
        <thead>
          <tr>
            {columns.map(({ field, label }) => {
              const active = sort.field === field;
              const nextDirection = active && sort.direction === 'ascending' ? 'descending' : 'ascending';
              return (
                <th key={field} scope="col" aria-sort={active ? sort.direction : undefined}>
                  <button
                    type="button"
                    className="variable-search-sort-button"
                    aria-label={`${label}: sort ${nextDirection}`}
                    aria-describedby={field === 'dateRange' && waterYearType ? 'variable-date-sort-note' : undefined}
                    onClick={() => onSort(field)}
                  >
                    {label}
                    <span className="variable-search-sort-arrow" aria-hidden="true">
                      {active ? (sort.direction === 'ascending' ? '↑' : '↓') : '↕'}
                    </span>
                  </button>
                </th>
              );
            })}
            <th scope="col">Select</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {variables.map((variable, index) => (
            <tr
              key={variable.id}
              className={selectedVariableId === variable.id ? 'variable-search-row--selected' : undefined}
              onClick={() => onSelectVariable(variable)}
            >
              <th scope="row">
                <span className="variable-search-identifier">{variable.identifier}</span>
                <span className="variable-search-run-name">{variable.runName}</span>
              </th>
              <td>{variable.description || '—'}</td>
              <td>{variable.location || '—'}</td>
              <td id={`${tableId}-${index}-type`}>{variable.componentType}</td>
              <td>{variable.units || '—'}</td>
              <td id={`${tableId}-${index}-interval`}>{variable.interval}</td>
              <td className="variable-search-date-range">
                {dateColumn(variable, waterYearType, yearsById.get(variable.id))}
              </td>
              <td>
                <input
                  type="radio"
                  name="analysis-variable"
                  aria-label={`Select ${variable.identifier} in ${variable.runName} for analysis`}
                  aria-describedby={`${tableId}-${index}-type ${tableId}-${index}-interval`}
                  checked={selectedVariableId === variable.id}
                  onChange={() => onSelectVariable(variable)}
                  onClick={event => event.stopPropagation()}
                />
              </td>
              <td>
                <button
                  type="button"
                  disabled={variable.source === 'database'}
                  title={variable.source === 'database' ? 'Database charts are provided by SCRUM-215.' : undefined}
                  aria-label={`View Chart for ${variable.identifier} in ${variable.runName}`}
                  onClick={event => {
                    event.stopPropagation();
                    onViewChart(variable, event.currentTarget);
                  }}
                >
                  View Chart
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// SCRUM-161: page through large result sets without rendering every row.
export function ResultsPager({ page, pageCount, pageSize, total, onPageChange, onPageSizeChange }) {
  const first = total ? (page - 1) * pageSize + 1 : 0;
  const last = Math.min(page * pageSize, total);

  return (
    <nav className="variable-search-pager" aria-label="Results pages">
      <label htmlFor="variable-page-size">Rows per page
        <select id="variable-page-size" value={pageSize} onChange={event => onPageSizeChange(Number(event.target.value))}>
          {PAGE_SIZES.map(size => <option key={size} value={size}>{size}</option>)}
        </select>
      </label>
      <p>{first.toLocaleString('en-US')}–{last.toLocaleString('en-US')} of {total.toLocaleString('en-US')}</p>
      <div className="variable-search-pager-buttons">
        <button type="button" disabled={page === 1} onClick={() => onPageChange(page - 1)}>Previous</button>
        <span>Page {page} of {pageCount}</span>
        <button type="button" disabled={page === pageCount} onClick={() => onPageChange(page + 1)}>Next</button>
      </div>
    </nav>
  );
}

export default VariableResults;
