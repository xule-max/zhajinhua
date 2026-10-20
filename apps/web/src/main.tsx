import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App'
import { MotionPreferenceProvider } from './animationSettings'
import { ClubArtworkSymbols } from './components/ClubMotionArtwork'
import './index.css'
import './components/MotionSettingsControls.css'
import './cardDesign.css'
import './controlTheme.css'
import './roomUniform.css'
import './motionPerformance.css'

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <MotionPreferenceProvider><ClubArtworkSymbols /><App /></MotionPreferenceProvider>
  </React.StrictMode>,
)
