import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

// StrictMode intentionally omitted: it double-mounts effects in dev, which
// would spin up two WebGL contexts / game loops for the imperative engine.
createRoot(document.getElementById('root')).render(<App />)
