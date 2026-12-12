import { AlertCircle, ArrowLeft, ArrowRight, CheckCircle2, ChevronRight, CircleHelp, GraduationCap, Menu, X } from 'lucide-react'
import { useState } from 'react'
import { Link, NavLink, useLocation } from 'react-router-dom'

export function Brand() {
  return <div className="brand"><span className="brand-icon"><GraduationCap size={23} /></span><span><strong>CampusFlow</strong><small>COMSATS ABBOTTABAD</small></span></div>
}

export function PublicLayout({ children }) {
  return <div className="public-shell">
    <header className="public-nav"><Link to="/login" aria-label="CampusFlow home"><Brand /></Link>
      <nav aria-label="Public navigation"><NavLink to="/login">Sign in</NavLink><NavLink to="/verify-challan">Verify challan</NavLink></nav>
    </header>
    <main className="public-content">{children}</main>
    <footer className="public-footer">CITE 2026 <span>•</span> University Chaos <span>•</span> Competition demo</footer>
  </div>
}

export function Shell({ profile, links, logout, title, children }) {
  const [menu, setMenu] = useState(false)
  const { pathname } = useLocation()
  return <div className="app-shell">
    <aside className={`sidebar ${menu ? 'sidebar-open' : ''}`}>
      <div className="sidebar-top"><Brand /><button className="icon-button mobile-only" aria-label="Close navigation" onClick={() => setMenu(false)}><X size={20} /></button></div>
      <div className="workspace"><div className="workspace-label">Workspace</div><strong>{profile.role === 'admin' ? 'Administration' : 'Student Portal'}</strong><span>Spring semester · 2027</span></div>
      <nav className="sidebar-nav" aria-label="Portal navigation">{links.map(([to,label,Icon]) => <NavLink key={to} to={to} onClick={() => setMenu(false)}><Icon size={18} /><span>{label}</span></NavLink>)}</nav>
      <div className="sidebar-bottom"><Link to="/verify-challan"><CircleHelp size={17} /> Verify a challan</Link>
        <div className="sidebar-account"><span className="avatar">{initials(profile.name)}</span><span><strong>{profile.name}</strong><small>{profile.roll_number}</small></span></div>
        <button className="button button-quiet signout" onClick={logout}>Sign out</button></div>
    </aside>
    {menu && <button className="mobile-overlay" aria-label="Close navigation" onClick={() => setMenu(false)} />}
    <div className="app-area">
      <header className="topbar"><button className="icon-button mobile-only" onClick={() => setMenu(true)} aria-label="Open navigation"><Menu size={21} /></button>
        <div className="crumb"><span>{profile.role === 'admin' ? 'Administration' : 'Student portal'}</span><ChevronRight size={14} /><b>{links.find(([to]) => to === pathname)?.[1] || title}</b></div>
        <span className="term"><span /> Spring 2027</span>
      </header>
      <main className="app-content">{children}</main>
    </div>
  </div>
}

function initials(name) {
  return name.trim().split(/\s+/).slice(0,2).map(word => word[0]).join('').toUpperCase()
}

export function PageTitle({ title, description, action }) {
  return <header className="page-title"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{action}</header>
}

export function Panel({ title, description, action, children, className = '' }) {
  return <section className={`panel ${className}`}>{(title || action) && <header className="panel-header"><div>{title && <h2>{title}</h2>}{description && <p>{description}</p>}</div>{action}</header>}{children}</section>
}

export function Status({ children, tone }) {
  const style = tone ?? ({ paid:'good', registered:'good', submitted:'good', open:'good', published:'good', ready:'good', rejected:'danger', invalid:'danger', closed:'neutral', generated:'warn', waitlisted:'warn' })[String(children).toLowerCase()] ?? 'neutral'
  return <span className={`status status-${style}`}>{children}</span>
}

export function Notice({ children, tone = 'error' }) {
  if (!children) return null
  const Icon = tone === 'success' ? CheckCircle2 : AlertCircle
  return <div className={`notice notice-${tone}`} role={tone === 'error' ? 'alert' : 'status'}><Icon size={18} /><span>{children}</span></div>
}

export function Feedback({ action }) {
  return <><Notice>{action.error}</Notice><Notice tone="success">{action.success}</Notice></>
}

export function LoadState({ resource, children }) {
  if (resource.loading) return <div className="load-state" role="status"><span className="spinner" /> Loading…</div>
  if (resource.error) return <div className="stack"><Notice>{resource.error}</Notice><button className="button" onClick={resource.reload}>Try again</button></div>
  return children(resource.data)
}

export function Empty({ children }) {
  return <p className="empty">{children}</p>
}

export function Metrics({ items }) {
  return <div className="metrics">{items.map(([label,value,Icon,detail]) => <article className="metric" key={label}><span className="metric-icon"><Icon size={19} /></span><div><p>{label}</p><strong>{value}</strong>{detail && <small>{detail}</small>}</div></article>)}</div>
}

export function Field({ label, children, ...props }) {
  return <label className="field"><span>{label}</span>{children || <input {...props} />}</label>
}

export function DataTable({ headings, rows, empty = 'No records found.' }) {
  if (!rows.length) return <Empty>{empty}</Empty>
  return <div className="table-scroll"><table><thead><tr>{headings.map(heading => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
    <tbody>{rows.map(([id, ...cells]) => <tr key={id}>{cells.map((cell,index) => <td key={headings[index]}>{cell}</td>)}</tr>)}</tbody></table></div>
}

export function Pager({ page, setPage, hasNext }) {
  return <div className="pagination"><button className="button button-small" disabled={page === 0} onClick={() => setPage(page - 1)}><ArrowLeft size={15} /> Previous</button><span>Page {page + 1}</span><button className="button button-small" disabled={!hasNext} onClick={() => setPage(page + 1)}>Next <ArrowRight size={15} /></button></div>
}
