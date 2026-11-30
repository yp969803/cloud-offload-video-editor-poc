import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import Poc from './poc/Poc.jsx'
import Probes from './poc/Probes.jsx'

// The Cardboard POC lives at /#poc; the original demo stays at /.
createRoot(document.getElementById('root')).render(
  <StrictMode>
    {location.hash === '#probes' ? <Probes /> : location.hash === '#poc' ? <Poc /> : <App />}
  </StrictMode>,
)
