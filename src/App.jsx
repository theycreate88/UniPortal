import { Bell, BookOpen, CalendarDays, ClipboardList, CreditCard, FileCheck2, GraduationCap, LayoutDashboard, ListChecks, SearchCheck, Wallet } from 'lucide-react'
import { lazy, Suspense } from 'react'
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom'
import { homeFor, useIdentity } from './lib/identity.js'
import { Panel, PublicLayout, Shell } from './components/Portal.jsx'
import './App.css'

const loadStudentPages = () => import('./StudentPortal.jsx')
const loadAdminPages = () => import('./AdminPortal.jsx')
const loadPublicPages = () => import('./PortalAuth.jsx')
const lazyPage = (load, name) => lazy(async () => ({ default: (await load())[name] }))
const Login = lazyPage(loadPublicPages, 'Login')
const VerifyChallan = lazyPage(loadPublicPages, 'VerifyChallan')

const studentPages = [
  ['/student/dashboard','Dashboard',LayoutDashboard,lazyPage(loadStudentPages,'StudentDashboard')],
  ['/student/challan','Fee & challan',CreditCard,lazyPage(loadStudentPages,'StudentChallan')],
  ['/student/register','Course registration',BookOpen,lazyPage(loadStudentPages,'StudentRegister')],
  ['/student/courses','My courses',ListChecks,lazyPage(loadStudentPages,'StudentCourses')],
  ['/student/datesheet','My date sheet',CalendarDays,lazyPage(loadStudentPages,'StudentDateSheet')],
  ['/student/results','My results',GraduationCap,lazyPage(loadStudentPages,'StudentResults')],
]
const adminPages = [
  ['/admin/dashboard','Dashboard',LayoutDashboard,lazyPage(loadAdminPages,'AdminDashboard')],
  ['/admin/courses','Manage courses',BookOpen,lazyPage(loadAdminPages,'AdminCourses')],
  ['/admin/challans','Challan management',Wallet,lazyPage(loadAdminPages,'AdminChallans')],
  ['/admin/window','Registration windows',Bell,lazyPage(loadAdminPages,'AdminWindow')],
  ['/admin/exams','Exams & date sheet',ClipboardList,lazyPage(loadAdminPages,'AdminExams')],
  ['/admin/results','Publish results',FileCheck2,lazyPage(loadAdminPages,'AdminResults')],
]
const StudentExam = lazyPage(loadStudentPages,'StudentExam')

function ProtectedPage({ role, identity, Page, title }) {
  if (identity.loading) return <PublicLayout><div className="load-state" role="status"><span className="spinner" /> Loading your university portal…</div></PublicLayout>
  if (!identity.profile) return <Navigate to="/login" replace />
  if (identity.profile.role !== role) return <PublicLayout><Panel className="verification-panel">
    <div className="form-emblem"><SearchCheck size={24} /></div><h1>Access denied</h1>
    <p className="muted">Your account does not have access to this workspace.</p>
    {identity.profile.role === 'teacher' ? <button className="button" onClick={identity.signOut}>Sign out</button>
      : <Link className="button button-primary" to={homeFor(identity.profile)}>Back to your dashboard</Link>}
  </Panel></PublicLayout>
  return <Shell title={title} profile={identity.profile} links={role === 'admin' ? adminPages : studentPages} logout={identity.signOut}>
    <Suspense fallback={<div className="load-state" role="status"><span className="spinner" /> Loading page…</div>}>
      <Page profile={identity.profile} />
    </Suspense>
  </Shell>
}

function PortalRoutes() {
  const identity = useIdentity()
  return <Routes>
    <Route path="/" element={<Navigate to="/login" replace />} />
    <Route path="/login" element={<Login identity={identity} />} />
    <Route path="/verify-challan" element={<VerifyChallan />} />
    {studentPages.map(([path,title,,Page]) => <Route key={path} path={path} element={<ProtectedPage role="student" identity={identity} Page={Page} title={title} />} />)}
    <Route path="/student/exam/:id" element={<ProtectedPage role="student" identity={identity} Page={StudentExam} title="Online exam" />} />
    {adminPages.map(([path,title,,Page]) => <Route key={path} path={path} element={<ProtectedPage role="admin" identity={identity} Page={Page} title={title} />} />)}
    <Route path="*" element={<PublicLayout><Panel className="verification-panel"><h1>Page not found</h1><Link className="button" to={identity.profile ? homeFor(identity.profile) : '/login'}>Return to the portal</Link></Panel></PublicLayout>} />
  </Routes>
}

export default function App() {
  return <BrowserRouter><Suspense fallback={<div className="load-state" role="status"><span className="spinner" /> Loading portal…</div>}><PortalRoutes /></Suspense></BrowserRouter>
}
