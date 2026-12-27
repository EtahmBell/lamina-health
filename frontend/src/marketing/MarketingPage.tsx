import { useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useAuth } from '../AuthProvider.tsx'
import laminaLogo from '../assets/lamina-logo-source.png'
import { signInPath } from '../Claim.tsx'
import { DemoDoorContext } from '../demoContext.ts'
import { pilotPaths } from '../pilotState.ts'
import { submitEarlyAccess, validateEarlyAccess, type EarlyAccessErrors, type EarlyAccessFields } from './marketingForm.ts'
import './marketing.css'

type Navigate = (path: string) => void

export const MARKETING_COPY = {
  hero: {
    headline: 'An extension of you.',
    supporting: 'Lamina is a personalized AI agent that learns how you practice, understands your preferences, and helps your team work the way you do.',
  },
} as const

const navItems = [
  { label: 'Overview', href: '#overview' },
  { label: 'How it works', href: '#how-it-works' },
  { label: 'Referrals', href: '#referrals' },
  { label: 'Our vision', href: '#vision' },
] as const

const capabilities = [
  { title: 'Review referrals', status: 'Pilot capability', body: 'Check incoming referrals against your practice criteria and identify missing information.' },
  { title: 'Prepare your day', status: 'In development', body: 'Bring together the patient information that matters to you in personalized pre-visit briefs.' },
  { title: 'Manage your inbox', status: 'In development', body: 'Organize incoming requests and prepare responses for your review.' },
  { title: 'Support scheduling', status: 'In development', body: 'Help identify appointment openings, cancellations, and waitlist opportunities.' },
  { title: 'Represent your practice', status: 'Pilot capability', body: 'Help referring clinicians understand your published scope, requirements, and referral process.' },
  { title: 'Coordinate care', status: 'In development', body: 'Help track outstanding requests, follow-ups, and handoffs across care teams.' },
] as const

const referralSteps = [
  ['Receive', 'An incoming referral enters the practice.'],
  ['Understand', 'Relevant information and referral details are organized.'],
  ['Review', 'The referral is checked against physician-approved practice criteria.'],
  ['Resolve', 'Missing documentation is identified and a follow-up request is prepared.'],
  ['Prepare', 'The completed referral is organized for the next step.'],
  ['Escalate', 'Exceptions requiring physician judgment are surfaced for review.'],
] as const

function Brand() {
  return <span className="marketing-brand"><span className="marketing-brand-symbol" aria-hidden="true"><img src={laminaLogo} alt="" /></span><span>Lamina</span></span>
}

function useMarketingMetadata() {
  useEffect(() => {
    const previousTitle = document.title
    const description = 'Lamina learns how you practice and helps your team manage referrals, prepare for patients, and coordinate everyday work around your preferences.'
    document.title = 'Lamina | Personalized AI Agents for Physicians'
    const touched: Array<{ element: HTMLMetaElement; created: boolean; previous: string | null }> = []
    const setMeta = (selector: string, attributes: Record<string, string>, content: string) => {
      let element = document.head.querySelector<HTMLMetaElement>(selector)
      const created = !element
      if (!element) {
        element = document.createElement('meta')
        Object.entries(attributes).forEach(([key, value]) => element!.setAttribute(key, value))
        document.head.appendChild(element)
      }
      touched.push({ element, created, previous: element.getAttribute('content') })
      element.setAttribute('content', content)
    }
    setMeta('meta[name="description"]', { name: 'description' }, description)
    setMeta('meta[property="og:title"]', { property: 'og:title' }, 'Lamina | Personalized AI Agents for Physicians')
    setMeta('meta[property="og:description"]', { property: 'og:description' }, description)
    setMeta('meta[property="og:type"]', { property: 'og:type' }, 'website')
    setMeta('meta[property="og:image"]', { property: 'og:image' }, new URL(laminaLogo, window.location.origin).href)
    return () => {
      document.title = previousTitle
      touched.forEach(({ element, created, previous }) => created ? element.remove() : previous === null ? element.removeAttribute('content') : element.setAttribute('content', previous))
    }
  }, [])
}

export function MarketingPage({ navigate }: { navigate: Navigate }) {
  const { loading, user } = useAuth()
  const [menuOpen, setMenuOpen] = useState(false)
  const [fields, setFields] = useState<EarlyAccessFields>({ fullName: '', email: '', role: '', specialty: '', organization: '', referralVolume: '', goals: '' })
  const [errors, setErrors] = useState<EarlyAccessErrors>({})
  const [submissionMessage, setSubmissionMessage] = useState('')
  const formRef = useRef<HTMLFormElement | null>(null)
  // "Try the demo": only a demo-sessions build provides the door (DemoPilotApp); otherwise no demo entry shows.
  const demo = useContext(DemoDoorContext)
  useMarketingMetadata()

  useEffect(() => { if (!loading && user) navigate(pilotPaths.home) }, [loading, user]) // eslint-disable-line react-hooks/exhaustive-deps

  const update = (key: keyof EarlyAccessFields) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
    setFields((current) => ({ ...current, [key]: event.target.value }))
    setErrors((current) => ({ ...current, [key]: undefined }))
    setSubmissionMessage('')
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    const nextErrors = validateEarlyAccess(fields)
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) {
      setSubmissionMessage('Please review the highlighted fields.')
      requestAnimationFrame(() => formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus())
      return
    }
    const result = await submitEarlyAccess(fields)
    if (!result.ok && result.reason === 'not_configured') setSubmissionMessage('Early-access submissions are not connected yet. Your information has not been sent or stored. Please keep this page open so your entries are not lost.')
  }
  const closeMenu = () => setMenuOpen(false)

  if (!loading && user) return <main className="marketing-loading"><p>Opening your workspace…</p></main>

  return <div className="marketing-page">
    <a className="marketing-skip" href="#main-content">Skip to content</a>
    <header className={demo ? 'marketing-header has-demo' : 'marketing-header'}>
      <a className="marketing-home-link" href="#overview" aria-label="Lamina home"><Brand /></a>
      {demo && <button className="marketing-link-button marketing-demo-phone" type="button" onClick={demo.enter} disabled={demo.starting}>Try the demo</button>}
      <button className="marketing-menu-button" type="button" aria-expanded={menuOpen} aria-controls="marketing-navigation" onClick={() => setMenuOpen((open) => !open)}>
        <span className="sr-only">Toggle navigation</span><span aria-hidden="true">{menuOpen ? 'Close' : 'Menu'}</span>
      </button>
      <nav id="marketing-navigation" className={menuOpen ? 'marketing-nav is-open' : 'marketing-nav'} aria-label="Main navigation">
        <div className="marketing-nav-links">{navItems.map((item) => <a key={item.href} href={item.href} onClick={closeMenu}>{item.label}</a>)}</div>
        <div className="marketing-nav-actions">
          {demo && <button className="marketing-link-button marketing-demo-link" type="button" onClick={() => { closeMenu(); demo.enter() }} disabled={demo.starting}>Try the demo</button>}
          <button className="marketing-link-button" type="button" onClick={() => navigate(signInPath(pilotPaths.home))}>Sign in</button>
          <a className="marketing-button small" href="#early-access" onClick={closeMenu}>Request early access</a>
        </div>
      </nav>
    </header>

    <main id="main-content">
      <section className="marketing-hero" id="overview">
        <div className="marketing-hero-copy">
          <p className="marketing-kicker">Personalized AI for physicians</p>
          <h1>{MARKETING_COPY.hero.headline}</h1>
          <p className="marketing-lede">{MARKETING_COPY.hero.supporting}</p>
          <div className="marketing-actions"><a className="marketing-button" href="#early-access">Request early access</a>{demo && <button className="marketing-button secondary" type="button" onClick={demo.enter} disabled={demo.starting}>Try the demo</button>}<a className="marketing-text-link" href="#how-it-works">See how it works <span aria-hidden="true">↓</span></a></div>
        </div>
        <PhysicianAgentVisual />
      </section>

      <section className="marketing-section personalization" id="how-it-works">
        <div className="marketing-section-heading"><p className="marketing-kicker">Personal to your practice</p><h2>Another you.</h2><p>Every physician has their own way of practicing medicine. Lamina learns yours.</p></div>
        <div className="marketing-three-up">
          <article><span>01</span><h3>Teach it</h3><p>Share your preferences, clinical interests, referral requirements, and the way you work.</p></article>
          <article><span>02</span><h3>Refine it</h3><p>Review what your agent learns, correct misunderstandings, and decide what it remembers.</p></article>
          <article><span>03</span><h3>Put it to work</h3><p>Apply your approved preferences across everyday workflows, within the permissions you set.</p></article>
        </div>
        <ReferralComparison />
      </section>

      <section className="marketing-section capabilities" aria-labelledby="capabilities-title">
        <div className="marketing-section-heading compact"><p className="marketing-kicker">Capabilities</p><h2 id="capabilities-title">How your agent can help.</h2><p>From incoming referrals to preparing for tomorrow’s patients, Lamina is designed to support the work surrounding patient care.</p></div>
        <div className="capability-grid">{capabilities.map((item) => <article key={item.title}><p className={item.status === 'Pilot capability' ? 'capability-status current' : 'capability-status'}>{item.status}</p><h3>{item.title}</h3><p>{item.body}</p></article>)}</div>
      </section>

      <section className="marketing-section referrals" id="referrals">
        <div className="marketing-section-heading"><p className="marketing-kicker">Initial focus</p><h2>It starts with referrals.</h2><p>From the moment a referral arrives, Lamina helps your team understand what’s needed, what’s missing, and what deserves your attention.</p></div>
        <ol className="referral-flow">{referralSteps.map(([title, body], index) => <li key={title}><span>{String(index + 1).padStart(2, '0')}</span><div><h3>{title}</h3><p>{body}</p></div></li>)}</ol>
        <div className="benefit-grid">
          <article><p className="marketing-kicker">For physicians</p><ul><li>Review exceptional cases.</li><li>Understand why a referral needs attention.</li><li>Maintain control over referral preferences.</li><li>Prepare for upcoming consultations.</li></ul></article>
          <article><p className="marketing-kicker">For practice teams</p><ul><li>Organize incoming referrals.</li><li>Identify missing documentation.</li><li>Track outstanding requests.</li><li>Prepare cases for scheduling.</li></ul></article>
        </div>
        <p className="referral-close">Routine work moves forward. <span>Your judgment stays central.</span></p>
        <p className="marketing-note">In the pilot, Lamina organizes and recommends. Your team approves external messages, scheduling steps, and referral decisions.</p>
      </section>

      <section className="marketing-section public-agent">
        <div className="marketing-section-heading"><p className="marketing-kicker">Public physician agent</p><h2>Be there, even when you’re not.</h2><p>Give referring clinicians a direct way to understand your practice, ask questions, and start a referral through your personalized agent.</p></div>
        <div className="public-agent-layout">
          <ul className="principle-list"><li>Control the practice information your public agent can share.</li><li>Make your scope and referral requirements easier to understand.</li><li>Let referring clinicians begin without joining Lamina.</li><li>Keep every answer within approved practice information.</li></ul>
          <ConversationExample />
        </div>
      </section>

      <section className="marketing-section control">
        <div className="marketing-section-heading compact"><p className="marketing-kicker">Physician control</p><h2>Always under your direction.</h2><p>You decide what Lamina knows, what it can do, and when it needs to ask.</p></div>
        <div className="control-grid"><article><h3>Your knowledge</h3><p>Review and approve what your agent learns.</p></article><article><h3>Your permissions</h3><p>Define which actions your agent can take.</p></article><article><h3>Your oversight</h3><p>Understand what your agent has done and why.</p></article><article><h3>Your judgment</h3><p>Retain authority over clinical decisions.</p></article></div>
      </section>

      <section className="marketing-vision" id="vision"><p className="marketing-kicker">Our vision</p><h2>One day, your agent could work with theirs.</h2><p>We’re building toward a future where personalized physician agents can coordinate across practices, exchange approved information, and help ensure that care doesn’t get lost between clinicians.</p><small>Future vision. Lamina is designed to be useful to an individual physician and practice first.</small></section>

      <section className="marketing-section early-access" id="early-access">
        <div className="early-access-intro"><p className="marketing-kicker">Early access</p><h2>Let’s build another you.</h2><p>We’re partnering with specialist physicians and their teams to shape the future of personalized healthcare AI.</p></div>
        <form ref={formRef} className="early-access-form" onSubmit={(event) => void submit(event)} noValidate>
          <div className="form-grid">
            <Field label="Full name" error={errors.fullName}><input value={fields.fullName} onChange={update('fullName')} autoComplete="name" aria-invalid={!!errors.fullName} /></Field>
            <Field label="Work email" error={errors.email}><input type="email" value={fields.email} onChange={update('email')} autoComplete="email" aria-invalid={!!errors.email} /></Field>
            <Field label="Role" error={errors.role}><select value={fields.role} onChange={update('role')} aria-invalid={!!errors.role}><option value="">Select one</option><option>Physician</option><option>Practice leader</option><option>Practice staff</option><option>Healthcare partner</option><option>Other</option></select></Field>
            <Field label="Specialty" error={errors.specialty}><input value={fields.specialty} onChange={update('specialty')} autoComplete="organization-title" aria-invalid={!!errors.specialty} /></Field>
            <Field label="Practice or organization" error={errors.organization} wide><input value={fields.organization} onChange={update('organization')} autoComplete="organization" aria-invalid={!!errors.organization} /></Field>
            <Field label="Approximate monthly referral volume (optional)"><input value={fields.referralVolume} onChange={update('referralVolume')} inputMode="numeric" /></Field>
            <Field label="What would you like your agent to help with? (optional)" wide><textarea value={fields.goals} onChange={update('goals')} rows={4} /></Field>
          </div>
          <p className="phi-reminder">Please do not include patient information.</p>
          {submissionMessage && <p className="form-message" role="status">{submissionMessage}</p>}
          <button className="marketing-button" type="submit">Request early access</button>
        </form>
      </section>
    </main>

    <footer className="marketing-footer"><div><Brand /><p>Personalized AI agents that support the way physicians practice.</p></div><nav aria-label="Footer navigation">{navItems.map((item) => <a key={item.href} href={item.href}>{item.label}</a>)}<button type="button" onClick={() => navigate(signInPath(pilotPaths.home))}>Sign in</button></nav><p>© {new Date().getFullYear()} Lamina</p></footer>
  </div>
}

function Field({ label, error, wide = false, children }: { label: string; error?: string; wide?: boolean; children: ReactNode }) {
  return <label className={wide ? 'form-field wide' : 'form-field'}><span>{label}</span>{children}{error && <small>{error}</small>}</label>
}

function PhysicianAgentVisual() {
  return <figure className="physician-agent-visual" aria-label="Illustration of a personalized agent learning Dr. Elizabeth Chen’s practice preferences">
    <div className="physician-card"><div className="physician-monogram">EC</div><div><strong>Dr. Elizabeth Chen</strong><span>Vascular Surgery</span></div></div>
    <div className="preference-list"><p>Practice preferences</p><ul><li>Review imaging before consultation</li><li>Reserve Friday mornings for procedures</li><li>Escalate urgent referral exceptions</li><li>Prioritize concise patient summaries</li></ul></div>
    <div className="agent-line" aria-hidden="true"><span></span></div>
    <div className="agent-badge"><span className="agent-mark"><i></i><i></i><i></i><i></i></span><div><small>Personalized agent</small><strong>Aligned to Dr. Chen</strong></div></div>
  </figure>
}

function ReferralComparison() {
  return <figure className="referral-comparison"><figcaption>One referral. Two physician-specific responses.</figcaption><div className="comparison-referral"><span>Incoming referral</span><strong>Imaging not attached</strong></div><div className="comparison-paths"><article><p>Dr. Chen</p><strong>Imaging required before scheduling</strong><span>Her agent prepares a request for the missing imaging.</span></article><article><p>Dr. Williams</p><strong>Imaging accepted after initial scheduling</strong><span>His agent prepares the referral for scheduling review.</span></article></div></figure>
}

function ConversationExample() {
  return <figure className="conversation-example"><figcaption>Illustrative conversation · no patient information</figcaption><div className="message clinician"><span>Referring clinician</span><p>Does Dr. Chen accept referrals for complex aortic aneurysms?</p></div><div className="message agent"><span>Dr. Chen’s Lamina</span><p>Yes. Dr. Chen accepts complex aortic referrals. Her practice requests recent imaging and the referring clinician’s assessment before review.</p></div><div className="message clinician"><span>Referring clinician</span><p>Can I start a referral?</p></div><div className="message agent"><span>Dr. Chen’s Lamina</span><p>I can walk you through the information her practice requires.</p></div></figure>
}
