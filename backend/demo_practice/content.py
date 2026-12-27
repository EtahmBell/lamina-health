"""Demo v2 content: one synthetic endocrinology practice, built fresh for every visitor.

Everything here is FICTIONAL. People and practices named on screen say "(Fictional)" or "(Synthetic)";
NPIs are in the 98xxxxxxxx range (real NPIs begin with 1 or 2, so none of these can be a real person).
Clinical details come from the old demo's synthetic fixtures (docs/DEMO_V2.md maps every one); dates are
relative to the day the practice is seeded, so "recent" results stay recent.
"""

from __future__ import annotations

import secrets
from dataclasses import dataclass, field
from datetime import date, timedelta

PRACTICE = {
    "name": "Saruhashi Endocrinology (Synthetic)",
    "specialty": "Endocrinology",
    "address": "200 Example Avenue, Suite 4, Oakland, CA 94612",
    "phone": "(555) 010-2400",
    "contact_email": "referrals@saruhashi-endo.example",
    "website": None,
}
STAFF_LABEL = "Front desk"
TIME_ZONE = "America/Los_Angeles"
SHADOW_DAYS = 12  # the agent has watched (shadow mode) this long


def npi_with_check_digit(first_nine: str) -> str:
    from backend.provider_network.identity import npi_checksum_valid

    return next(first_nine + str(digit) for digit in range(10) if npi_checksum_valid(first_nine + str(digit)))


def new_lucy_npi() -> str:
    """A fresh synthetic NPI per demo practice (one active claim per NPI is enforced by the database)."""
    return npi_with_check_digit("98" + "".join(secrets.choice("0123456789") for _ in range(7)))


@dataclass(frozen=True)
class Clinician:
    key: str
    first: str
    last: str
    specialty: str
    taxonomy: str
    city: str
    practice: str | None = None
    fax: str | None = None
    npi_stem: str = ""

    @property
    def npi(self) -> str:
        return npi_with_check_digit(self.npi_stem)

    @property
    def name(self) -> str:
        return f"Dr. {self.first} {self.last} (Fictional)"


LUCY = Clinician("lucy", "Lucy", "Saruhashi", "Endocrinology, Diabetes & Metabolism", "207RE0101X", "Oakland",
                 PRACTICE["name"])

# Old demo physicians, recast: referring physicians and/or Network colleagues (docs/DEMO_V2.md).
CLINICIANS = {c.key: c for c in (
    Clinician("cha", "Lianne", "Cha", "Family Medicine", "207Q00000X", "Oakland",
              "Cha Family Medicine (Synthetic)", "fax (555) 010-3100", "980000101"),
    Clinician("kim", "Daniel", "Kim", "Internal Medicine", "207R00000X", "Oakland",
              "Bayside Internal Medicine (Synthetic)", "fax (555) 010-3200", "980000102"),
    Clinician("torres", "Marcus", "Torres", "Internal Medicine", "207R00000X", "Oakland",
              "Torres Internal Medicine (Synthetic)", "fax (555) 010-3300", "980000103"),
    Clinician("bell", "Celeste", "Bell", "Cardiovascular Disease", "207RC0000X", "Oakland",
              "Bay Heart Associates (Synthetic)", "referrals@bayheart.example", "980000104"),
    Clinician("jung", "Iain", "Jung", "Nephrology", "207RN0300X", "Oakland",
              "East Bay Kidney Care (Synthetic)", "fax (555) 010-3500", "980000105"),
    Clinician("sanchez", "Tiffany", "Sanchez", "Gastroenterology", "207RG0100X", "Oakland",
              "Lakeshore Gastroenterology (Synthetic)", "fax (555) 010-3600", "980000106"),
    Clinician("chen", "Noah", "Chen", "Endocrinology, Diabetes & Metabolism", "207RE0101X", "Oakland",
              npi_stem="980000107"),
    Clinician("okonkwo", "Adaeze", "Okonkwo", "Endocrinology, Diabetes & Metabolism", "207RE0101X", "San Francisco",
              npi_stem="980000108"),
    Clinician("rossi", "Elena", "Rossi", "Clinical Cardiac Electrophysiology", "207RC0001X", "Oakland",
              npi_stem="980000109"),
)}
# Added to the practice's Network by NPI (the rest appear there because they referred patients).
NETWORK_COLLEAGUES = ("chen", "okonkwo", "jung", "sanchez", "bell", "rossi")


def sender(key: str) -> dict:
    clinician = CLINICIANS[key]
    return {"name": clinician.name, "practice": clinician.practice, "contact": clinician.fax}


# ------------------------------------------------------------------ rules (Lucy's confirmed rules)

RULES = [
    {
        "referral_type": "Diabetes management",
        "good_fit": ["type 2 diabetes not at goal", "type 1 diabetes with hypoglycaemia", "treatment intensification"],
        "required": [{"key": "recent_a1c", "label": "Recent HbA1c", "required": True, "freshness_days": 180},
                     {"key": "renal_function", "label": "Renal function (eGFR)", "required": True, "freshness_days": 365}],
        "helpful": [{"key": "glucose_log", "label": "Home glucose log", "required": False}],
        "urgent_signals": ["recurrent hypoglycaemia", "diabetic ketoacidosis"],
        "modality": "in_person",
        "aliases": ["diabetes", "uncontrolled diabetes", "type 2 diabetes"],
        "judgment": ["I want to see patients whose HbA1c keeps rising despite two or more agents."],
        "publish": True,
    },
    {
        "referral_type": "Thyroid nodule",
        "good_fit": ["solid nodule", "indeterminate cytology"],
        "required": [{"key": "thyroid_ultrasound", "label": "Thyroid ultrasound", "required": True, "freshness_days": 365},
                     {"key": "tsh", "label": "Recent TSH", "required": True, "freshness_days": 90}],
        "urgent_signals": ["stridor", "rapid growth"],
        "modality": "econsult",
        "publish": True,
    },
    {
        "referral_type": "Adrenal nodule",
        "good_fit": ["incidental adrenal nodule"],
        "required": [{"key": "adrenal_ct", "label": "Adrenal-protocol CT", "required": True},
                     {"key": "hormone_workup", "label": "Hormone workup (metanephrines, 1 mg dexamethasone test)",
                      "required": True}],
        "modality": "econsult",
        "publish": False,
    },
    {
        "referral_type": "Osteoporosis",
        "good_fit": ["fragility fracture", "T-score -2.5 or lower"],
        "required": [{"key": "dxa", "label": "DXA scan", "required": True, "freshness_days": 730},
                     {"key": "vitamin_d", "label": "Vitamin D level", "required": True, "freshness_days": 365}],
        "modality": "econsult",
        "publish": True,
    },
    {
        "referral_type": "Resistant hypertension",
        "scope_policy": "case_by_case",
        "judgment": ["I decide each one: an endocrine cause (aldosteronism) is mine; kidney-led disease goes to nephrology."],
        "modality": "unspecified",
        "publish": False,
    },
    {
        "referral_type": "Anaemia",
        "aliases": ["iron deficiency anaemia", "iron-deficiency anemia", "iron deficiency", "anemia"],
        "scope_policy": "out_of_scope",
        "judgment": ["Unexplained iron-deficiency anaemia goes to gastroenterology first (Dr. Tiffany Sanchez)."],
        "modality": "unspecified",
        "publish": False,
    },
]
# A rule change made later in the story: osteoporosis visits may be either kind (the conflict).
OSTEOPOROSIS_EITHER = "either"
TEACHING = "For osteoporosis referrals I also want a calcium level."


# ------------------------------------------------------------------------------------- referrals


@dataclass
class Packet:
    filename: str
    pages: list[str]

    @property
    def text(self) -> str:
        return "\f".join(self.pages)


@dataclass
class Case:
    key: str
    patient: dict
    sender: str
    referral_type: str
    reason: str
    received_days_ago: float
    clinical_context: str | None = None
    sender_priority: str | None = None
    items: list[tuple[str, str, int | None]] = field(default_factory=list)  # (key, value, observed days ago)
    item_source: str = "staff_entered"
    packet: Packet | None = None


def _us(today: date, days: int) -> str:
    day = today - timedelta(days=days)
    return f"{day.month}/{day.day}/{day.year}"


def cases(today: date) -> dict[str, Case]:
    """Every referral in the practice, keyed. `today` is the practice's day at seeding time."""
    us = lambda days: _us(today, days)
    patient = lambda name, dob, sex, phone=None, insurance="Lamina Demo PPO": {
        "name": name, "date_of_birth": dob, "sex": sex, "phone": phone, "insurance": insurance}
    all_cases = [
        # ----------------------------------------------------------------- the five headline patients
        Case("tonjit", patient("Tonjit Askarov", "1974-03-18", "male", "(555) 010-4101"), "cha",
             "Diabetes management",
             "Persistent worsening type 2 diabetes despite medication escalation. Please evaluate for treatment "
             "intensification and additional management options.",
             received_days_ago=1.2, sender_priority="soon",
             clinical_context="HbA1c 7.1 → 9.6 % over 18 months on metformin, then metformin + sitagliptin. "
                              "Weight up from 84 to 91 kg. Renal function and urine albumin normal.",
             items=[("recent_a1c", "HbA1c 9.6 %", 33), ("renal_function", "eGFR 97 mL/min/1.73m²", 80),
                    ("glucose_log", "Fasting glucose 214 mg/dL", 33)],
             packet=Packet("cha-referral-askarov.txt", [
                 ("Referral to Endocrinology -- SYNTHETIC DEMO RECORD\n"
                 "From: Dr. Lianne Cha (Fictional), Cha Family Medicine (Synthetic)\n"
                 "Patient: Tonjit Askarov  DOB: 03/18/1974\n"
                 "Reason for referral: Persistent worsening type 2 diabetes despite medication escalation.\n"
                 "Priority: Soon\n"
                 "\n"
                 "Relevant history:\n"
                 "- Type 2 diabetes, diagnosed 2021, managed entirely in primary care\n"
                 "- No prior endocrinology evaluation\n"
                 "- Weight increased from about 84 kg to 91 kg over 18 months\n"),
                 ("Medications: Metformin 1000 mg twice daily; Sitagliptin 100 mg daily (added Sept last year)\n"
                 "Allergies: No known drug allergies\n"),
                 ("Results:\n"
                 f"HbA1c {us(460)}: 7.1 %\n"
                 f"HbA1c {us(276)}: 7.8 %\n"
                 f"HbA1c {us(215)}: 8.7 %\n"
                 f"HbA1c {us(33)}: 9.6 %\n"
                 f"Fasting glucose {us(33)}: 214 mg/dL\n"),
                 (f"Renal function {us(80)}: creatinine 0.9 mg/dL, eGFR 97 mL/min/1.73m2\n"
                 f"Urine albumin/creatinine {us(80)}: 18 mg/g (normal)\n"),
             ])),
        Case("priya", patient("Priya Shah", "1971-07-02", "female", "(555) 010-4102"), "kim",
             "Diabetes management",
             "Uncontrolled type 2 diabetes, not at goal. Is there an endocrine cause we are missing, and how should we intensify?",
             received_days_ago=4.1, sender_priority="routine",
             items=[("renal_function", "eGFR 74 mL/min/1.73m²", 250), ("recent_a1c", "HbA1c 9.2 %", 240)],
             packet=Packet("kim-referral-shah.txt", [
                 ("Referral to Endocrinology -- SYNTHETIC DEMO RECORD\n"
                 "From: Dr. Daniel Kim (Fictional), Bayside Internal Medicine (Synthetic)\n"
                 "Patient: Priya Shah  DOB: 07/02/1971\n"
                 "Question: Endocrine cause for poor control? Advice on intensification.\n"
                 "\n"
                 "Relevant history:\n"
                 "- Type 2 diabetes for 9 years\n"
                 "- Rounded face and easy bruising noted by the patient this year\n"
                 "- Hypertension\n"),
                 ("Medications: Metformin 1000 mg twice daily; Glipizide 10 mg daily; Lisinopril 20 mg daily\n"
                 "Results:\n"
                 f"HbA1c {us(240)}: 9.2 %\n"
                 f"eGFR {us(250)}: 74 mL/min/1.73m2\n"),
             ])),
        Case("jordan", patient("Jordan Lee", "1964-05-09", "male", "(555) 010-4103"), "cha",
             "Resistant hypertension",
             "Resistant hypertension on three drugs with progressive renal dysfunction. Is there an endocrine cause "
             "(aldosteronism?) or should nephrology lead?",
             received_days_ago=0.2,
             items=[],
             packet=Packet("cha-referral-lee.txt", [
                 ("Referral to Endocrinology -- SYNTHETIC DEMO RECORD\n"
                 "From: Dr. Lianne Cha (Fictional), Cha Family Medicine (Synthetic)\n"
                 "Patient: Jordan Lee  DOB: 05/09/1964\n"
                 "Reason for referral: Resistant hypertension; endocrine cause or nephrology?\n"
                 "\n"
                 "Relevant history:\n"
                 "- Resistant hypertension\n"
                 "- Type 2 diabetes\n"
                 "- Progressive chronic kidney disease\n"
                 "\n"
                 "Medications: Lisinopril 40 mg daily; Amlodipine 10 mg daily; Chlorthalidone 25 mg daily\n"),
                 ("Results:\n"
                 f"Creatinine {us(690)}: 1.1 mg/dL (eGFR 68)\n"
                 f"Creatinine {us(570)}: 1.3 mg/dL (eGFR 59)\n"
                 f"Creatinine {us(333)}: 1.6 mg/dL (eGFR 48)\n"
                 f"Creatinine {us(109)}: 1.8 mg/dL (eGFR 41)\n"
                 "Aldosterone/renin: not done\n"),
             ])),
        Case("maria", patient("Maria Santos", "1972-11-23", "female", "(555) 010-4104"), "cha",
             "Iron deficiency anaemia",
             "Fatigue with persistent iron-deficiency anaemia despite oral iron. Could this be endocrine?",
             received_days_ago=0.3,
             packet=Packet("cha-referral-santos.txt", [
                 ("Referral -- SYNTHETIC DEMO RECORD\n"
                 "From: Dr. Lianne Cha (Fictional), Cha Family Medicine (Synthetic)\n"
                 "Patient: Maria Santos  DOB: 11/23/1972\n"
                 "Reason for referral: Fatigue; persistent iron-deficiency anaemia despite an adequate oral iron trial.\n"
                 "\n"
                 "Relevant history:\n"
                 "- Fatigue with reduced exercise tolerance; no acute instability\n"
                 "- No prior upper or lower endoscopy\n"
                 "- No established bleeding source\n"
                 "\n"
                 "Medications: Ferrous sulfate 325 mg daily\n"),
                 ("Results:\n"
                 f"Hemoglobin {us(424)}: 10.8 g/dL\n"
                 f"Hemoglobin {us(269)}: 10.1 g/dL\n"
                 f"Hemoglobin labs {us(102)}: 9.5 g/dL, ferritin 7 ng/mL, MCV 74 fL\n"
                 f"TSH {us(102)}: 2.1 mIU/L (normal)\n"),
             ])),
        Case("marcus", patient("Marcus Chen", "1955-01-30", "male", "(555) 010-4105"), "torres",
             "Syncope",
             "Recurrent unexplained syncope, three episodes in two months. Endocrine cause?",
             received_days_ago=2.3,
             packet=Packet("torres-referral-chen.txt", [
                 ("Referral to Endocrinology -- SYNTHETIC DEMO RECORD\n"
                 "From: Dr. Marcus Torres (Fictional), Torres Internal Medicine (Synthetic)\n"
                 "Patient: Marcus Chen  DOB: 01/30/1955\n"
                 "Reason for referral: Recurrent unexplained syncope.\n"
                 "\n"
                 "Relevant history:\n"
                 "- Three syncopal episodes in two months, one while seated\n"
                 "- No cardiology evaluation yet\n"
                 f"Results: Glucose {us(20)}: 96 mg/dL; TSH {us(20)}: 1.4 mIU/L\n"),
             ])),
        # ------------------------------------------------------------------------ other work in flight
        Case("dana", patient("Dana Whitfield", "1980-08-14", "female", "(555) 010-4106"), "kim",
             "Thyroid nodule", "1.6 cm solid right thyroid nodule found on carotid imaging. Please evaluate.",
             received_days_ago=0.15, item_source="sender_submitted",
             items=[("thyroid_ultrasound", "1.6 cm solid right-lobe nodule (TI-RADS 4)", 12), ("tsh", "TSH 1.7 mIU/L", 12)]),
        Case("dana_dup", patient("WHITFIELD, DANA M", "1980-08-14", "female", "555-010-4106"), "kim",
             "Thyroid nodule", "Solid nodule on the right: ultrasound report for the referral sent earlier (faxed separately).",
             received_days_ago=0.1, item_source="sender_submitted",
             items=[("thyroid_ultrasound", "1.6 cm solid right-lobe nodule (TI-RADS 4)", 12), ("tsh", "TSH 1.7 mIU/L", 12)]),
        Case("peter", patient("Peter Wallace", "1959-10-04", "male", "(555) 010-4107", "Bay Demo HMO"), "kim",
             "Osteoporosis", "Osteoporosis after a distal radius fragility fracture; five years on alendronate. Drug holiday?",
             received_days_ago=11.6,
             items=[("dxa", "DXA: hip T-score -2.6", 70), ("vitamin_d", "Vitamin D 31 ng/mL", 70)]),
        Case("elena", patient("Elena Martinez", "1980-02-11", "female", "(555) 010-4108"), "torres",
             "Diabetes management", "Type 1 diabetes with hypoglycaemia overnight on basal insulin. Please review her regimen.",
             received_days_ago=1.6,
             items=[("recent_a1c", "HbA1c 7.2 %", 40), ("renal_function", "eGFR 102 mL/min/1.73m²", 120)]),
        Case("helen", patient("Helen Okafor", "1952-06-27", "female", "(555) 010-4109"), "bell",
             "Adrenal nodule", "2.1 cm left adrenal nodule found on chest CT during atrial fibrillation workup.",
             received_days_ago=0.25,
             items=[("adrenal_ct", "Chest CT: 2.1 cm left adrenal nodule, 8 HU", 9)]),
        # ----------------------------------------------------------------------- closed history (shadow)
        Case("grace", patient("Grace Lindqvist", "1949-12-01", "female", "(555) 010-4110"), "kim",
             "Osteoporosis", "Osteoporosis after a hip fragility fracture.", received_days_ago=11.1,
             items=[("dxa", "DXA: hip T-score -2.9", 40), ("vitamin_d", "Vitamin D 28 ng/mL", 40)]),
        Case("lena", patient("Lena Fischer", "1974-09-19", "female", "(555) 010-4111"), "cha",
             "Thyroid nodule", "1.1 cm thyroid nodule on ultrasound, TSH normal.", received_days_ago=10.9,
             items=[("thyroid_ultrasound", "1.1 cm nodule (TI-RADS 3)", 30), ("tsh", "TSH 2.3 mIU/L", 30)]),
        Case("daniel", patient("Daniel Cho", "1965-04-08", "male", "(555) 010-4112", "Bay Demo HMO"), "kim",
             "Diabetes management", "Type 2 diabetes not at goal after adding semaglutide.", received_days_ago=10.2,
             items=[("recent_a1c", "HbA1c 7.6 %", 25), ("renal_function", "eGFR 81 mL/min/1.73m²", 25)]),
        Case("aisha", patient("Aisha Khan", "1997-05-14", "female", "(555) 010-4113", "Bay Demo HMO"), "cha",
             "Hyperthyroidism", "Graves disease on methimazole; please co-manage.", received_days_ago=9.3),
        Case("walter", patient("Walter Osei", "1958-02-20", "male", "(555) 010-4114"), "torres",
             "Diabetes management", "Steroid-induced hyperglycaemia (type 2 diabetes not at goal) with repeated prednisone courses for COPD.",
             received_days_ago=9.1,
             items=[("recent_a1c", "HbA1c 7.4 %", 20), ("renal_function", "eGFR 69 mL/min/1.73m²", 20)]),
        Case("esteban", patient("Esteban Ruiz", "1993-07-07", "male", "(555) 010-4115"), "torres",
             "Headaches -- pituitary?", "Chronic migraine; pituitary cause? MRI brain normal.", received_days_ago=8.2),
        Case("kim_nguyen", patient("Kim Nguyen", "1968-01-25", "female", "(555) 010-4116"), "kim",
             "Thyroid nodule", "1.4 cm solid thyroid nodule, TSH normal.", received_days_ago=7.9,
             items=[("thyroid_ultrasound", "1.4 cm nodule (TI-RADS 4)", 15), ("tsh", "TSH 1.1 mIU/L", 15)]),
        Case("maya", patient("Maya Thompson", "1992-03-03", "female", "(555) 010-4117"), "cha",
             "Thyroid nodule", "Thyroid nodule with indeterminate FNA cytology. Repeat biopsy or surgery?",
             received_days_ago=7.1,
             items=[("thyroid_ultrasound", "2.2 cm nodule, FNA indeterminate (Bethesda III)", 21),
                    ("tsh", "TSH 1.9 mIU/L", 21)]),
        Case("victor", patient("Victor Lindgren", "1977-11-11", "male", "(555) 010-4118"), "bell",
             "Adrenal nodule", "1.8 cm incidental right adrenal nodule on cardiac CT.", received_days_ago=6.2,
             items=[("adrenal_ct", "Adrenal CT: 1.8 cm, 6 HU", 14),
                    ("hormone_workup", "Metanephrines normal; 1 mg dexamethasone cortisol 1.2 µg/dL", 10)]),
        Case("omar", patient("Omar Haddad", "1963-08-30", "male", "(555) 010-4119"), "sanchez",
             "Osteoporosis", "Low bone density after years of malabsorption (coeliac disease).", received_days_ago=5.2,
             items=[("dxa", "DXA: spine T-score -2.7", 30), ("vitamin_d", "Vitamin D 19 ng/mL", 30)]),
        Case("robert", patient("Robert Greene", "1968-06-16", "male", "(555) 010-4120"), "kim",
             "Diabetes management", "Type 2 diabetes not at goal with obesity; persistent hyperglycaemia on basal insulin.",
             received_days_ago=4.3,
             items=[("recent_a1c", "HbA1c 9.1 %", 30), ("renal_function", "eGFR 77 mL/min/1.73m²", 30)]),
        Case("ruth", patient("Ruth Adeyemi", "1966-12-09", "female", "(555) 010-4121"), "cha",
             "Diabetes management", "Type 2 diabetes not at goal on metformin and empagliflozin.", received_days_ago=3.1,
             items=[("recent_a1c", "HbA1c 8.8 %", 14), ("renal_function", "eGFR 64 mL/min/1.73m²", 14)]),
        Case("samuel", patient("Samuel Brooks", "1954-04-22", "male", "(555) 010-4122"), "jung",
             "Osteoporosis", "Osteoporosis with CKD stage 3b; is bisphosphonate safe?", received_days_ago=2.1,
             items=[("dxa", "DXA: hip T-score -2.8", 60), ("vitamin_d", "Vitamin D 34 ng/mL", 60)]),
    ]
    return {case.key: case for case in all_cases}


# ------------------------------------------------------------------ Home: a normal day and a busy day
# Lucy's Home on a NORMAL day (the default, what every visitor gets) lists three things: Tonjit's
# decision and two fit questions (Jordan Lee, Maria Santos). A BUSY day (DEV ONLY: chosen through
# scripts/dev_demo_server.py, never on the hosted demo) lists eleven: two urgent -- Elena Martinez by
# Lucy's own "Urgent if" rule (recurrent hypoglycaemia), Tonjit Askarov because the referring office
# marked it urgent -- six more decisions, the same two fit questions and one rule to confirm (the
# calcium teaching proposal). Everything here is fictional.
HOME_DAYS = ("normal", "busy")
ELENA_BUSY_REASON = ("Type 1 diabetes with recurrent hypoglycaemia overnight on basal insulin. "
                     "Please review her regimen.")


def busy_cases(today: date) -> dict[str, Case]:
    """The six extra decisions of the busy day: complete referrals, each marked ready by Front desk."""
    patient = lambda name, dob, sex, phone: {"name": name, "date_of_birth": dob, "sex": sex, "phone": phone,
                                             "insurance": "Lamina Demo PPO"}
    extra = [
        Case("hana", patient("Hana Kobayashi", "1969-02-17", "female", "(555) 010-4131"), "kim",
             "Thyroid nodule", "1.3 cm solid nodule in the left thyroid lobe on ultrasound. Please advise on biopsy.",
             received_days_ago=3.4,
             items=[("thyroid_ultrasound", "1.3 cm solid left-lobe nodule (TI-RADS 4)", 12), ("tsh", "TSH 1.4 mIU/L", 12)]),
        Case("arjun", patient("Arjun Mehta", "1972-10-05", "male", "(555) 010-4132"), "torres",
             "Diabetes management", "Type 2 diabetes not at goal on metformin and glipizide. Please advise on intensification.",
             received_days_ago=2.8,
             items=[("recent_a1c", "HbA1c 8.9 %", 20), ("renal_function", "eGFR 88 mL/min/1.73m²", 20)]),
        Case("sofia", patient("Sofia Brennan", "1951-07-29", "female", "(555) 010-4133"), "jung",
             "Osteoporosis", "Osteoporosis after a vertebral fragility fracture; not on treatment yet.",
             received_days_ago=2.2,
             items=[("dxa", "DXA: spine T-score -2.7", 90), ("vitamin_d", "Vitamin D 30 ng/mL", 90)]),
        Case("kwame", patient("Kwame Asante", "1966-03-12", "male", "(555) 010-4134"), "bell",
             "Adrenal nodule", "Incidental adrenal nodule, 1.6 cm on the right, found on cardiac CT.",
             received_days_ago=1.9,
             items=[("adrenal_ct", "Adrenal CT: 1.6 cm, 7 HU", 15),
                    ("hormone_workup", "Metanephrines normal; 1 mg dexamethasone cortisol 1.0 µg/dL", 10)]),
        Case("ingrid", patient("Ingrid Solberg", "1975-12-21", "female", "(555) 010-4135"), "cha",
             "Diabetes management", "Type 2 diabetes not at goal despite metformin and dapagliflozin.",
             received_days_ago=0.9,
             items=[("recent_a1c", "HbA1c 8.4 %", 10), ("renal_function", "eGFR 70 mL/min/1.73m²", 10)]),
        Case("luis", patient("Luis Ortega", "1983-05-08", "male", "(555) 010-4136"), "cha",
             "Thyroid nodule", "1.5 cm solid nodule on the right found on neck imaging; TSH normal.",
             received_days_ago=0.5,
             items=[("thyroid_ultrasound", "1.5 cm solid right-lobe nodule (TI-RADS 4)", 8), ("tsh", "TSH 2.0 mIU/L", 8)]),
    ]
    return {case.key: case for case in extra}
