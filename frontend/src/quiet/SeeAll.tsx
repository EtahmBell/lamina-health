import { useEffect, useRef, useState } from 'react'
import type { HomeItem } from '../pilotApi.ts'
import { Dialog, DialogHead } from './Dialog.tsx'
import { countWord, type CalmHome, type GroupId, type Voice } from './needs.ts'

const GROUP_ROWS = 5

/**
 * "See all N" (calm pass, mockup 4): every waiting item in a pop-up over Home, grouped by kind
 * with counts, most urgent first within each group. Each item has the same Later and action pills
 * as the Home rows; a fit question's action opens the one-at-a-time fit pop-up.
 */
export function SeeAll({ calm, voice, later, focus, onClose, onLater, onOpen, onAnswer }: {
  calm: CalmHome; voice: Voice; later: string[]; focus?: GroupId; onClose: () => void
  onLater: (key: string) => void; onOpen: (item: HomeItem) => void; onAnswer: (item: HomeItem) => void
}) {
  const target = useRef<HTMLHeadingElement>(null)
  useEffect(() => { if (focus) target.current?.scrollIntoView({ block: 'start' }) }, [focus])
  const title = 'Everything waiting for you'
  const [expanded, setExpanded] = useState<string[]>([])
  return <Dialog label={title} onClose={onClose}>
    <DialogHead title={title} onClose={onClose} sub={`${countWord(calm.total)} ${calm.total === 1 ? 'item' : 'items'}, most urgent first.`} />
    {calm.groups.map((group) => <section key={group.id} className="calm-dialog-group" aria-labelledby={`all-${group.id}`}>
      <h3 id={`all-${group.id}`} ref={group.id === focus ? target : undefined} className="calm-label">{group.title} · {group.items.length}</h3>
      {group.id === 'fit' ? <ul className="calm-rows small"><li className="calm-row">
        <div className="calm-row-text"><div className="calm-row-name">{countWord(group.items.length)} {group.items.length === 1 ? 'fit question' : 'fit questions'}</div>
          <div className="calm-row-reason" title={group.items.map((entry) => entry.name).join(', ')}>{group.items.map((entry) => entry.name).join(', ')}</div></div>
        <button type="button" className="calm-pill primary" onClick={() => onAnswer(group.items[0].item)} aria-label={`Answer: ${group.items.length} fit questions`}>Answer</button>
      </li></ul>
      : <ul className="calm-rows small">{group.items.filter((_, index) => index < GROUP_ROWS || expanded.includes(group.id)).map((entry) => {
        const aside = later.includes(entry.key)
        const fit = group.id === 'fit'
        return <li key={entry.key} className="calm-row">
          <div className="calm-row-text">
            <div className="calm-row-name">{entry.name}{aside && <span className="calm-tag">Set aside</span>}</div>
            <div className="calm-row-reason" title={entry.reason}>{entry.reason}</div>
          </div>
          {!fit && <button type="button" className="calm-pill" aria-pressed={aside} onClick={() => onLater(entry.key)}
            aria-label={`${aside ? 'Bring back' : 'Later'}: ${entry.name}`}>{aside ? 'Bring back' : 'Later'}</button>}
          <button type="button" className="calm-pill primary" onClick={() => fit ? onAnswer(entry.item) : onOpen(entry.item)}
            aria-label={`${fit ? 'Answer' : entry.action}: ${entry.name}`}>{fit ? 'Answer' : entry.action}</button>
        </li>
      })}</ul>}
      {group.id !== 'fit' && group.items.length > GROUP_ROWS && <button type="button" className="calm-text-button" aria-expanded={expanded.includes(group.id)}
        onClick={() => setExpanded((list) => list.includes(group.id) ? list.filter((id) => id !== group.id) : [...list, group.id])}>
        {expanded.includes(group.id) ? 'Show fewer' : `Show ${group.items.length - GROUP_ROWS} more`}</button>}
    </section>)}
  </Dialog>
}
