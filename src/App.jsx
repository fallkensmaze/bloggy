import { Routes, Route } from 'react-router-dom'
import { lazy, Suspense } from 'react'
import Layout from './components/Layout'
import Blog from './pages/Blog'
import ConvertUnits from './pages/ConvertUnits'
import DecayCalculator from './pages/DecayCalculator'
import RestricionesLu177 from './pages/RestricionesLu177'
import UniformidadGamma from './pages/UniformidadGamma'
import TomoUniformity from './pages/TomoUniformity'
import CorAnalysis from './pages/CorAnalysis'
import RTPlanCompare from './pages/RTPlanCompare'
import Tg43Calculator from './pages/Tg43Calculator'
import AcrQcPage from './pages/AcrQcPage'
import MriProtocolCompare from './pages/MriProtocolCompare'
import LectorRapido from './pages/LectorRapido'
import InformeTanques from './pages/InformeTanques'
import PetNemaFractionation from './pages/PetNemaFractionation'
import PetNemaAnalysis from './pages/PetNemaAnalysis'
import RtAnonymizer from './pages/RtAnonymizer'
import QCodes from './pages/QCodes'
import BandPlan from './pages/BandPlan'
import MorseTrainer from './pages/MorseTrainer'
import RadioExam from './pages/RadioExam'
import FdtdSimulator from './pages/FdtdSimulator'
import EmergencyRadioLab from './pages/EmergencyRadioLab'
import RadioAudioStation from './pages/RadioAudioStation'
import AprsReceiver from './pages/AprsReceiver'
import AprsSender from './pages/AprsSender'
import SstvStation from './pages/SstvStation'
import Admin from './pages/Admin'
import QuizCreator from './pages/QuizCreator'
import QuizList from './pages/QuizList'
import QuizHost from './pages/QuizHost'
import QuizJoin from './pages/QuizJoin'
import PasteCreate from './pages/PasteCreate'
import PasteView from './pages/PasteView'
import ExamAdminList from './pages/ExamAdminList'
import ExamHost from './pages/ExamHost'
import ExamPrintTickets from './pages/ExamPrintTickets'
import ExamJoin from './pages/ExamJoin'
import FilmDosimetry from './pages/FilmDosimetry'
import GammaCameraQC, { GammaMonthly } from './pages/GammaCameraQC'
import MccAnalyzer from './pages/MccAnalyzer'

const ShieldingPage = lazy(() => import('./pages/ShieldingPage'))
const VimQuest = lazy(() => import('./pages/VimQuest'))
const MorseRunner = lazy(() => import('./pages/MorseRunner'))
const CwDecoder = lazy(() => import('./pages/CwDecoder'))
const LineasTransmision = lazy(() => import('./pages/LineasTransmision'))
const CursoBaterias = lazy(() => import('./pages/CursoBaterias'))
const UniformidadDomo = lazy(() => import('./pages/UniformidadDomo'))

function App() {
  return (
    <Routes>
      <Route path="/blindajes" element={<Suspense fallback={<p role="status">Abriendo el taller…</p>}><ShieldingPage /></Suspense>} />
      <Route path="/" element={<Layout />}>
        <Route index element={<Blog />} />
        <Route path="convert-units" element={<ConvertUnits />} />
        <Route path="decay-calculator" element={<DecayCalculator />} />
        <Route path="restricciones-lu177" element={<RestricionesLu177 />} />
        <Route path="uniformidad-gamma" element={<UniformidadGamma />} />
        <Route path="uniformidad-tomografica" element={<TomoUniformity />} />
        <Route path="uniformidad-domo" element={<Suspense fallback={<p role="status">Cargando…</p>}><UniformidadDomo /></Suspense>} />
        <Route path="centro-rotacion-spect" element={<CorAnalysis />} />
        <Route path="resolucion-espacial-gamma" element={<GammaCameraQC mode="resolution" />} />
        <Route path="sensibilidad-gamma" element={<GammaCameraQC mode="sensitivity" />} />
        <Route path="informe-mensual-gamma" element={<GammaMonthly />} />
        <Route path="rtplan-compare" element={<RTPlanCompare />} />
        <Route path="tg43-calculator" element={<Tg43Calculator />} />
        <Route path="acr-qc" element={<AcrQcPage />} />
        <Route path="comparar-protocolos-rm" element={<MriProtocolCompare />} />
        <Route path="lector" element={<LectorRapido />} />
        <Route path="vim-quest" element={<Suspense fallback={<p role="status">Preparando la aventura…</p>}><VimQuest /></Suspense>} />
        <Route path="informe-tanques" element={<InformeTanques />} />
        <Route path="pet-nema-fraccionamiento" element={<PetNemaFractionation />} />
        <Route path="pet-nema-analisis" element={<PetNemaAnalysis />} />
        <Route path="rt-anonymizer" element={<RtAnonymizer />} />
        <Route path="q-codes" element={<QCodes />} />
        <Route path="plan-bandas" element={<BandPlan />} />
        <Route path="morse" element={<MorseTrainer />} />
        <Route path="morse-runner" element={<Suspense fallback={<p role="status">Cargando Morse Runner…</p>}><MorseRunner /></Suspense>} />
        <Route path="decodificador-morse" element={<Suspense fallback={<p role="status">Cargando el decodificador…</p>}><CwDecoder /></Suspense>} />
        <Route path="radioaficionado" element={<RadioExam />} />
        <Route path="fdtd-simulator" element={<FdtdSimulator />} />
        <Route path="red-emergencia" element={<EmergencyRadioLab />} />
        <Route path="estacion-radio" element={<RadioAudioStation />} />
        <Route path="aprs" element={<AprsReceiver />} />
        <Route path="aprs-emisor" element={<AprsSender />} />
        <Route path="sstv" element={<SstvStation />} />
        <Route path="dosimetria-pelicula" element={<FilmDosimetry />} />
        <Route path="analizador-mcc" element={<MccAnalyzer />} />
        <Route path="cursos/lineas-transmision" element={<Suspense fallback={<p role="status">Abriendo el curso…</p>}><LineasTransmision /></Suspense>} />
        <Route path="cursos/baterias" element={<Suspense fallback={<p role="status">Abriendo el curso…</p>}><CursoBaterias /></Suspense>} />
      </Route>
      <Route path="/admin" element={<Admin />} />
      <Route path="/quiz-creator" element={<QuizCreator />} />
      <Route path="/quizzes" element={<QuizList />} />
      <Route path="/host/:quizId" element={<QuizHost />} />
      <Route path="/join" element={<QuizJoin />} />
      <Route path="/ptb" element={<PasteCreate />} />
      <Route path="/ptb/:pasteId" element={<PasteView />} />
      <Route path="/exam-admin" element={<ExamAdminList />} />
      <Route path="/exam-admin/:sessionId" element={<ExamHost />} />
      <Route path="/exam-admin/:sessionId/print" element={<ExamPrintTickets />} />
      <Route path="/exam/join/:sessionId/:ticketSecret" element={<ExamJoin />} />
    </Routes>
  )
}

export default App
