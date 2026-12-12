import { ArrowRight, BookOpen, CalendarDays, Fingerprint, GraduationCap, ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { Link, Navigate } from 'react-router-dom'
import { supabase } from './lib/supabaseClient.js'
import { homeFor } from './lib/identity.js'
import { authEmail, query, rpc, useAction } from './lib/portal.js'
import { Feedback, Field, Notice, Panel, PublicLayout, Status } from './components/Portal.jsx'

export function Login({ identity }) {
  const action = useAction()
  if (identity.profile && identity.profile.role !== 'teacher') return <Navigate to={homeFor(identity.profile)} replace />
  return <PublicLayout><div className="login-layout">
    <section className="login-hero"><div className="hero-content">
      <div className="hero-label"><GraduationCap size={17} /> ACADEMIC PORTAL</div>
      <h1>Your semester<br />starts here<span>.</span></h1>
      <p>Manage fees, register for courses, and track your academic results in one place.</p>
      <div className="hero-features"><span><ShieldCheck size={18} /> Verified fees</span><span><BookOpen size={18} /> Fair registration</span><span><CalendarDays size={18} /> Exam schedules</span></div>
    </div><div className="hero-grid" aria-hidden="true" /></section>
    <Panel className="login-panel"><div className="form-emblem"><Fingerprint size={25} /></div>
      <h2>Sign in to CampusFlow</h2><p className="muted">Use your university roll number or email to continue.</p>
      {identity.error && <Notice>{identity.error}</Notice>}
      {identity.profile?.role === 'teacher' && <Notice tone="info">This demo provides student and administration workspaces. <button className="text-button" onClick={identity.signOut}>Sign out</button></Notice>}
      {!supabase && <Notice tone="info">Set the Supabase project URL and public key to enable sign-in.</Notice>}
      <form className="stack login-form" onSubmit={event => {
        event.preventDefault()
        const form = new FormData(event.currentTarget)
        action.run(() => query(supabase.auth.signInWithPassword({
          email: authEmail(form.get('identifier')), password: form.get('password'),
        })))
      }}>
        <Field label="Roll number or email" name="identifier" autoComplete="username" placeholder="e.g. FA24-BCS-001" required />
        <Field label="Password" name="password" type="password" autoComplete="current-password" placeholder="Enter your password" required />
        <Feedback action={action} /><button className="button button-primary full-width" disabled={!supabase || identity.loading || action.busy}>Sign in <ArrowRight size={17} /></button>
      </form>
      <p className="login-help">Checking a fee payment? <Link to="/verify-challan">Verify a challan</Link></p>
    </Panel>
  </div></PublicLayout>
}

const verification = {
  GENUINE_PAID: ['Genuine and paid','This challan matches a recorded payment.','good'],
  UNPAID: ['Unpaid','This challan exists and payment is outstanding.','warn'],
  REJECTED: ['Rejected','The university has rejected this challan.','danger'],
  INVALID_CODE: ['Invalid verification code','Check the code and try again.','danger'],
  NOT_FOUND: ['Challan not found','Check the challan number and try again.','danger'],
}

export function VerifyChallan() {
  const action = useAction()
  const [result,setResult] = useState(null)
  return <PublicLayout><Panel className="verification-panel"><div className="form-emblem"><ShieldCheck size={25} /></div>
    <h1>Verify a challan</h1><p className="muted">Check a university fee record using the challan number and verification code.</p>
    {!supabase && <Notice tone="info">Supabase must be configured to verify a challan.</Notice>}
    <form className="stack login-form" onSubmit={async event => {
      event.preventDefault()
      const form = new FormData(event.currentTarget)
      setResult(null)
      const response = await action.run(() => rpc('verify_challan',{ p_number:form.get('number'), p_code:form.get('code') }))
      if (response.ok) setResult(verification[response.value])
    }}>
      <Field label="Challan number" name="number" placeholder="Enter challan number" required />
      <Field label="Verification code" name="code" placeholder="Enter verification code" required />
      <Feedback action={action} />
      <button className="button button-primary full-width" disabled={!supabase || action.busy}><ShieldCheck size={17} /> Verify challan</button>
    </form>
    {result && <div className="verification-result" role="status"><Status tone={result[2]}>{result[0]}</Status><p>{result[1]}</p></div>}
  </Panel></PublicLayout>
}
