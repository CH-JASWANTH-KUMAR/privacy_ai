import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { sanitizeObservation, sendSanitizedToAgent } from '../../lib/privacy';
import {
  createPrivacyEngineAdapter,
  setPrivacyEngineAdapter,
} from '../../lib/browser/privacy-bridge';
import App from './App.tsx';
import './style.css';

// Initialize Member 2's local privacy engine and approved egress client
// BEFORE the side panel renders or processes any user requests.
setPrivacyEngineAdapter(
  createPrivacyEngineAdapter({
    sanitizeObservation,
    sendSanitizedToAgent,
  }),
);

const rootEl = document.getElementById('root');
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
