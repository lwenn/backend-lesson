import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { StudyProvider } from './state/study'
import './styles/base.css'
import './styles/layout.css'
import './styles/catalog.css'
import './styles/reader.css'
import './styles/dialogs.css'
import './styles/responsive.css'
import './pages/library.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StudyProvider>
      <App />
    </StudyProvider>
  </StrictMode>,
)
