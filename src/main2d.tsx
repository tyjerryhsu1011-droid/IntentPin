import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App2D } from './apps/App2D';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App2D />
  </StrictMode>,
);
