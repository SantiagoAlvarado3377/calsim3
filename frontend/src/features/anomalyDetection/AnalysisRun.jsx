import { useEffect, useRef, useState } from 'react';
import spinnerIcon from '../../assets/anomaly-analysis-spinner.svg';
import completeIcon from '../../assets/anomaly-step-complete.svg';
import progressIcon from '../../assets/anomaly-step-spinner.svg';
import AnalysisResults from './AnalysisResults.jsx';

const steps = [
  'Preparing selected observations',
  'Evaluating unusual patterns',
  'Generating findings for review',
];
const previewStepDurationMs = 1200;

function AnalysisRun({ configuration, variableLabel, sample, onReturn }) {
  const [activeStep, setActiveStep] = useState(0);
  const headingRef = useRef(null);
  const finished = activeStep >= steps.length;
  const { run } = configuration;

  useEffect(() => {
    if (finished) return;
    // The detection engine will replace these timed preview steps. Unmounting cancels the preview.
    const timer = setTimeout(() => setActiveStep(activeStep + 1), previewStepDurationMs);
    return () => clearTimeout(timer);
  }, [activeStep, finished]);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const selection = `${run.name} / ${variableLabel}`;

  if (finished) {
    return (
      <AnalysisResults configuration={configuration} selection={selection} sample={sample} onReturn={onReturn} />
    );
  }

  return (
    <section className="anomaly-run" aria-labelledby="anomaly-run-title">
      <div className="anomaly-run-panel anomaly-progress">
        <span className="anomaly-progress-icon" aria-hidden="true"><img className="anomaly-spinner" src={spinnerIcon} alt="" /></span>
        <h2 id="anomaly-run-title" ref={headingRef} tabIndex={-1}>Analyzing monthly time-series data.</h2>
        <p className="anomaly-run-selection">{selection}</p>
        <ol className="anomaly-progress-steps" aria-label="Analysis steps" aria-live="polite">
          {steps.map((step, index) => {
            const status = index < activeStep ? 'Complete' : index === activeStep ? 'In progress' : 'Waiting';
            return (
              <li key={step} aria-current={index === activeStep ? 'step' : undefined}>
                <span className="anomaly-step-label">
                  {index < activeStep && <img src={completeIcon} alt="" />}
                  {index === activeStep && <img className="anomaly-spinner" src={progressIcon} alt="" />}
                  {step}
                </span>
                <span>{status}</span>
              </li>
            );
          })}
        </ol>
        <button className="anomaly-run-button" type="button" onClick={onReturn}>Cancel Analysis</button>
      </div>
    </section>
  );
}

export default AnalysisRun;
