import { useState } from 'react';
import Dashboard from './pages/Dashboard';
import DataExplorer from './pages/DataExplorer';
import CompareRuns from './pages/CompareRuns';
import VariableSearch from './pages/VariableSearch';
import ImportData from './pages/ImportData'; 
import AnomalyDetection from './pages/AnomalyDetection.jsx';
import { mockSimulationRuns } from './data/mockSimulationRuns.js';
import SimulationRuns from './pages/SimulationRuns';
import { ActiveRunContext } from './components/ActiveRunContext.js';
import { callDatabase } from './features/variableSearch/database.js';
import { readDssCatalog } from './features/variableSearch/dss/readDssCatalog.js';
import './App.css';

const sidebarDestinations = [
    { id: 'dashboard', label: 'Dashboard' },
    { id: 'import-data', label: 'Import Data' },
    { id: 'simulation-runs', label: 'Simulation Runs' },
    { id: 'variable-search', label: 'Variable Search' },
    { id: 'data-explorer', label: 'Data Explorer' },
    { id: 'compare-runs', label: 'Compare Runs' },
    { id: 'anomaly-detection', label: 'Anomaly Detection' },
];

function Sidebar({ currentPage, onNavigate, isImporting }) {
    return (
        <aside className="sidebar">
            <h2>CalSim 3 Copilot</h2>
            <nav aria-label="Main navigation">
                {sidebarDestinations.map(destination => (
                    <button
                        key={destination.id}
                        type="button"
                        disabled={isImporting}
                        onClick={() => onNavigate(destination.id)}
                        aria-current={currentPage === destination.id ? 'page' : undefined}
                    >
                        {destination.label}
                    </button>
                ))}
            </nav>
        </aside>
    );
}

function PageContent({ currentPage, onNavigate, importedRuns, recentActivity, onImport, analysisSelection, desktopImport, isImporting }) {
    if (currentPage === 'dashboard') {
        return (
            <Dashboard
                onNavigate={onNavigate}
                runs={importedRuns}
                activities={recentActivity}
            />
        );
    }
    if (currentPage === 'simulation-runs') return <SimulationRuns />;
    if (currentPage === 'data-explorer') return <DataExplorer onNavigate={onNavigate} />;
    if (currentPage === 'compare-runs') return <CompareRuns analysisSelection={analysisSelection} />;
    if (currentPage === 'variable-search') return <VariableSearch onNavigate={onNavigate} />;
    if (currentPage === 'anomaly-detection') return <AnomalyDetection analysisSelection={analysisSelection} onNavigate={onNavigate} />;
    if (currentPage === 'import-data') {
        const existingRunNames = (desktopImport ? importedRuns : [...mockSimulationRuns, ...importedRuns])
            .map(run => run.name);
        return <ImportData onImport={onImport} existingRunNames={existingRunNames} desktopImport={desktopImport} isImporting={isImporting} />;
    }

    return null;
}

function App({ importedRuns = [], recentActivity = [] }) {
    const [navigation, setNavigation] = useState({ page: 'dashboard', analysisSelection: null });
    const currentPage = navigation.page;
    const [runs, setRuns] = useState(importedRuns);
    const [isImporting, setIsImporting] = useState(false);
    const desktopImport = typeof window.calsim?.call === 'function' && typeof window.calsim?.pathForFile === 'function';
    // Keep the selection above the pages so navigation doesn't reset it.
    const [selectedRunId, setSelectedRunId] = useState('');
    const activeRunId = runs.some(run => run.id === selectedRunId)
        ? selectedRunId
        : runs[0]?.id ?? '';

    function navigate(page, analysisSelection = null) {
        setNavigation({ page, analysisSelection });
    }

    function changeActiveRun(runId) {
        setSelectedRunId(runId);
        setNavigation(current => ({ ...current, analysisSelection: null }));
    }

    // Re-importing or switching the active run invalidates an imported input.
    const input = navigation.analysisSelection;
    const analysisSelection = input && (!input.run.file || (
        input.run.id === activeRunId && runs.includes(input.run)
    )) ? input : null;

    function addRun(run) {
        setRuns(current => [...current, run]);
        setSelectedRunId(run.id);
    }

    async function importDesktopRun(run) {
        setIsImporting(true);
        try {
            const path = window.calsim.pathForFile(run.file);
            if (!path) throw new Error('Choose the DSS file again to import it from disk.');
            const saved = await callDatabase('dss_import_run', { path, name: run.name, description: run.description });
            addRun({ ...saved, file: run.file });
            return saved;
        } catch (error) {
            if (error.code !== 'dss_library_unavailable') throw error;
            const catalog = await readDssCatalog(run.file).catch(() => []);
            if (!catalog.length) throw error;
            addRun(run);
            return null;
        } finally {
            setIsImporting(false);
        }
    }

    // SCRUM-150: Re-import File swaps in a new file for the same run.
    function replaceRunFile(runId, file) {
        setRuns(current => current.map(run => (run.id === runId ? { ...run, file, source: file.name } : run)));
    }

    return (
        <ActiveRunContext.Provider value={{ runs, activeRunId, onActiveRunChange: changeActiveRun, onRunFileChange: replaceRunFile }}>
            <div className={`app-layout app-layout--${currentPage}`}>
                <Sidebar currentPage={currentPage} onNavigate={navigate} isImporting={isImporting} />
                <PageContent
                    currentPage={currentPage}
                    onNavigate={navigate}
                    importedRuns={runs}
                    recentActivity={recentActivity}
                    onImport={desktopImport ? importDesktopRun : addRun}
                    analysisSelection={analysisSelection}
                    desktopImport={desktopImport}
                    isImporting={isImporting}
                />
            </div>
        </ActiveRunContext.Provider>
    );
}

export default App;
