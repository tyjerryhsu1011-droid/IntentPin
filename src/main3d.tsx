import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App3D } from './apps/App3D';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App3D />
  </StrictMode>,
);
