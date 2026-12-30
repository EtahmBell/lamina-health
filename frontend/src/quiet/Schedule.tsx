/* Referral follow-ups: the scheduling pop-ups. Schedule (the physician asks staff to book the visit: a
 * specific time, or a window for Front desk to pick), Confirm booking (staff record the booked time, which
 * may differ), and the Accept confirmation's optional "Schedule now" step. Nothing here books anything or
 * contacts anyone outside the practice: staff book the visit in the practice's EHR. */
import { useId, useState } from 'react'
import type { ReferralDetail, VisitRequestInput } from '../pilotApi.ts'
import { dayIn, practiceTimeZone } from './dates.ts'
import { Dialog, DialogHead } from './Dialog.tsx'
import { firstName, SCHEDULE_FOOT } from './referralView.ts'
import { defaultVisitType } from './visit.ts'

type Window = 'within_2_weeks' | 'within_month' | 'range'

/** The form both the Schedule pop-up and the Accept step use. Default: let Front desk pick, within 2 weeks. */
export function useScheduleForm(detail: ReferralDetail) {
  const [when, setWhen] = useState<'window' | 'specific'>('window')
  const [window, setWindow] = useState<Window>('within_2_weeks')
  const [date, setDate] = useState('')
  const [time, setTime] = useState('10:00')
  const [start, setStart] = useState('')
  const [end, setEnd] = useState('')
  const [visitType, setVisitType] = useState(defaultVisitType(detail.effective_triage?.suggested_modality ?? detail.recommendation?.suggested_modality))
  const [note, setNote] = useState('')
  const valid = when === 'specific' ? Boolean(date && time) : window !== 'range' || Boolean(start && end && end >= start)
  const value = (): VisitRequestInput => when === 'specific'
    ? { when, date, time, visit_type: visitType, note: note.trim() || null }
    : { when, window, window_start: window === 'range' ? start : null, window_end: window === 'range' ? end : null, visit_type: visitType, note: note.trim() || null }
  return { when, setWhen, window, setWindow, date, setDate, time, setTime, start, setStart, end, setEnd, visitType, setVisitType, note, setNote, valid, value }
}
type Form = ReturnType<typeof useScheduleForm>

function ScheduleFields({ form, scheduler }: { form: Form; scheduler: string }) {
  const name = useId()
  const today = dayIn(new Date(), practiceTimeZone())
  return <div className="sched-form">
    <fieldset className="sched-group">
      <legend className="qs-label">When</legend>
      <label className="sched-option"><input type="radio" name={`${name}-when`} checked={form.when === 'window'} onChange={() => form.setWhen('window')} /> Let {scheduler} pick</label>
      {form.when === 'window' && <div className="sched-sub">
        <select aria-label="Window" value={form.window} onChange={(event) => form.setWindow(event.target.value as Window)}>
          <option value="within_2_weeks">Within 2 weeks</option>
          <option value="within_month">Within a month</option>
          <option value="range">Between two dates</option>
        </select>
        {form.window === 'range' && <span className="sched-range">
          <input type="date" aria-label="From" min={today} value={form.start} onChange={(event) => form.setStart(event.target.value)} />
          <span aria-hidden="true">–</span>
          <input type="date" aria-label="To" min={form.start || today} value={form.end} onChange={(event) => form.setEnd(event.target.value)} />
        </span>}
      </div>}
      <label className="sched-option"><input type="radio" name={`${name}-when`} checked={form.when === 'specific'} onChange={() => form.setWhen('specific')} /> A specific time</label>
      {form.when === 'specific' && <div className="sched-sub">
        <input type="date" aria-label="Visit date" min={today} value={form.date} onChange={(event) => form.setDate(event.target.value)} />
        <input type="time" aria-label="Visit time" step={900} value={form.time} onChange={(event) => form.setTime(event.target.value)} />
      </div>}
    </fieldset>
    <fieldset className="sched-group">
      <legend className="qs-label">Visit type</legend>
      <span className="sched-inline">
        <label className="sched-option"><input type="radio" name={`${name}-type`} checked={form.visitType === 'in_person'} onChange={() => form.setVisitType('in_person')} /> In person</label>
        <label className="sched-option"><input type="radio" name={`${name}-type`} checked={form.visitType === 'telehealth'} onChange={() => form.setVisitType('telehealth')} /> Telehealth</label>
      </span>
    </fieldset>
    <label className="ref-field"><span>Note to {scheduler} (optional)</span>
      <input type="text" maxLength={300} value={form.note} onChange={(event) => form.setNote(event.target.value)} placeholder="e.g. mornings suit her" /></label>
    <p className="qs-small sched-foot">{SCHEDULE_FOOT.replace('Front desk', scheduler)}</p>
  </div>
}

/** Who books it, by name when the server knows it ("Front desk"); else "Front desk". */
const schedulerOf = (detail: ReferralDetail) => {
  const named = detail.visit?.sent_to ?? detail.scheduler
  return named && named !== 'staff' ? named : 'Front desk'
}

/** "Schedule Tonjit": the physician asks staff to book the visit. */
export function ScheduleDialog({ detail, busy, onClose, onSend, accepted = false }: {
  detail: ReferralDetail; busy: boolean; onClose: () => void; onSend: (value: VisitRequestInput) => void; accepted?: boolean
}) {
  const form = useScheduleForm(detail)
  const first = firstName(detail.referral.patient.name)
  const scheduler = schedulerOf(detail)
  const title = accepted ? `Accepted. Schedule ${first} now?` : `Schedule ${first}`
  return <Dialog label={title} onClose={onClose} className="sched-dialog">
    <DialogHead title={title} sub={accepted ? 'Optional: you can schedule later from the referral.' : undefined} onClose={onClose} />
    <ScheduleFields form={form} scheduler={scheduler} />
    <div className="ref-dialog-actions">
      <button type="button" className="calm-pill primary" disabled={busy || !form.valid} onClick={() => onSend(form.value())}>Send to {scheduler}</button>
      <button type="button" className="calm-pill" onClick={onClose}>{accepted ? 'Skip for now' : 'Cancel'}</button>
    </div>
  </Dialog>
}

/** Staff (or the physician, without staff): record the visit as booked in the EHR. The time may differ. */
export function ConfirmVisitDialog({ detail, busy, onClose, onConfirm }: {
  detail: ReferralDetail; busy: boolean; onClose: () => void; onConfirm: (date: string, time: string, note: string) => void
}) {
  const asked = detail.visit?.requested_time ? new Date(detail.visit.requested_time) : null
  const zone = practiceTimeZone()
  const [date, setDate] = useState(asked ? dayIn(asked, zone) : '')
  const [time, setTime] = useState(asked ? asked.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: zone }) : '10:00')
  const [note, setNote] = useState('')
  const first = firstName(detail.referral.patient.name)
  const title = `Confirm ${first}’s visit`
  return <Dialog label={title} onClose={onClose} className="sched-dialog">
    <DialogHead title={title} sub="The time you booked in your EHR. It can differ from what was asked." onClose={onClose} />
    <div className="sched-form">
      <div className="sched-sub sched-flush">
        <input type="date" aria-label="Booked date" value={date} onChange={(event) => setDate(event.target.value)} />
        <input type="time" aria-label="Booked time" step={300} value={time} onChange={(event) => setTime(event.target.value)} />
      </div>
      <label className="ref-field"><span>Note (optional)</span><input type="text" maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} /></label>
      <p className="qs-small sched-foot">Lamina doesn’t book in your EHR or contact the patient.</p>
    </div>
    <div className="ref-dialog-actions">
      <button type="button" className="calm-pill primary" disabled={busy || !date || !time} onClick={() => onConfirm(date, time, note)}>Confirm booking</button>
      <button type="button" className="calm-pill" onClick={onClose}>Cancel</button>
    </div>
  </Dialog>
}
