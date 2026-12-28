import type { CSSProperties, ReactNode } from 'react'

/**
 * One page frame for Home, Patients and Activity (and the full Needs-you list): the same centred
 * column, the same distance from the top bar to the title, the same serif title, the same small line
 * under it, and room at the bottom to scroll the last item clear of the floating ask bar. The pages
 * only fill it, so they can't drift apart again. Measurements: quiet/frame.css.
 *
 * `sub` is the line under the title (Home's "Keeping watch" pill, Patients' counts, Activity's summary);
 * give it the `page-frame-sub` class. `titleClass`/`titleStyle` carry a page's own load motion.
 */
export function PageFrame({ label, className, title, titleClass = '', titleStyle, headClass = '', aside, sub, children }: {
  label: string; className: string; title: ReactNode; titleClass?: string; titleStyle?: CSSProperties
  headClass?: string; aside?: ReactNode; sub?: ReactNode; children?: ReactNode
}) {
  return <div className={`calm-page page-frame ${className}`}>
    <main className="page-frame-main" aria-label={label}>
      <div className={`page-frame-head ${headClass}`.trim()}>
        <h1 className={`page-frame-title ${titleClass}`.trim()} style={titleStyle}>{title}</h1>
        {aside}
      </div>
      {sub}
      {children}
    </main>
  </div>
}
