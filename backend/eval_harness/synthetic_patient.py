"""Builds a throwaway, in-memory PatientRecord from a SyntheticCaseContext.

Never persisted, never touching the real PATIENTS fixture dict or any live
demo workflow state (Part D/N of the eval-harness pass). Feeds directly
into the SAME backend.clinical.build_patient_context() the product itself
uses, so every downstream deterministic function this harness calls runs
the real production logic against it -- never a parallel evaluation-only
reimplementation (Part M).
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from backend.models import LabObservation, PatientRecord, SyntheticCaseContext

# Relative to the day the case runs, so a "recent" lab stays inside the 180-day requirement windows
# (fixed calendar dates silently aged out of them and turned passing cases into failures).
_RECENT_DAYS_AGO, _EARLIER_DAYS_AGO = 60, 240


def _days_ago(days: int) -> str:
    return (datetime.now(UTC).date() - timedelta(days=days)).isoformat()


def build_synthetic_patient(case_id: str, context: SyntheticCaseContext) -> PatientRecord:
    _EARLIER, _RECENT = _days_ago(_EARLIER_DAYS_AGO), _days_ago(_RECENT_DAYS_AGO)
    labs: list[LabObservation] = []
    for index, value in enumerate(context.hba1c_trend):
        labs.append(LabObservation(date=_EARLIER if index == 0 else _RECENT, test="HbA1c", value=value, unit="%"))
    for index, value in enumerate(context.fasting_glucose_trend):
        labs.append(
            LabObservation(date=_EARLIER if index == 0 else _RECENT, test="fasting_glucose", value=value, unit="mg/dL")
        )
    if context.recent_creatinine is not None:
        labs.append(LabObservation(date=_RECENT, test="creatinine", value=context.recent_creatinine, unit="mg/dL"))
    if context.recent_egfr is not None:
        labs.append(LabObservation(date=_RECENT, test="eGFR", value=context.recent_egfr, unit="mL/min/1.73m2"))
    return PatientRecord(
        id=f"synthetic-eval-{case_id}",
        display_name="Synthetic evaluation patient (not a real person)",
        age=context.age,
        diagnoses=context.diagnoses,
        medications=context.current_medications,
        labs=labs,
        clinical_notes=[],
        insurance="Lamina Demo PPO",
        location="Synthetic evaluation harness",
        referral_question=context.clinical_question,
    )
