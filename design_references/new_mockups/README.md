# Lamina — new UX mockups (Nov 28, 2026)

Approved direction for the UX rehaul. Synthetic data only.

These `.html` files are design-canvas sources. Their inline styles are the exact intended values. `{{...}}`, `<sc-for>`, `<sc-if>` and the `<script type="text/x-dc">` blocks are template loops and conditionals; read them as "repeat this row for each item". They will not render as-is in a normal browser. Screenshots (`*.png`) of each mockup sit alongside where available.

## Screens

| File | Screen |
|---|---|
| new_mockup_1_web_home.html | Web Home: greeting and narrative sentence, central "Ask Lamina" box, Needs you, While you were away, right rail (Continue / Your patients / Your agent) |
| new_mockup_2_web_patients.html | Web Patients: search and ask combined, filters, patient-oriented rows, right rail |
| new_mockup_3_web_activity.html | Web Activity: Inbox, "What I did" with stage labels, right rail "Your agent" (today's question, learned this week, links) |
| new_mockup_4_web_patients_scrolled.html | Web scrolled state: the ask box docks as a slim bar at the bottom centre |
| new_mockup_5_web_conversation.html | Web conversation: chat in the centre column, evidence with sources in a side panel, inline actions, proposed representation change |
| new_mockup_6_mobile_home.html | Mobile Home |
| new_mockup_7_mobile_conversation.html | Mobile conversation |
| new_mockup_8_mobile_patients.html | Mobile Patients |
| new_mockup_9_mobile_activity.html | Mobile Activity: tabs Inbox / Agent log / Your agent |

## Principles

These are the two PDFs in this folder:

- The EHR stays the chart of record. Lamina prepares and coordinates around it.
- Staff keep their responsibilities. Exceptions go to the right person; the physician sees only what needs clinical judgement.
- No added work: no new inbox on top of existing ones, no duplicate entry, no approvals for already-delegated routine tasks.
- Every agent action shows its stage (proposed → prepared → approved → sent → received → confirmed). Never claim more than what is confirmed.

## Design tokens

| Role | Value |
|---|---|
| Ground | `#F6F4EF` |
| Surfaces | `#FFFFFF`, `#FBFAF7` |
| Ink | `#1C2430` |
| Secondary text | `#5A6270` (body grey `#3E4652`) |
| Primary / agent (slate blue-grey) | `#34475B` |
| Tint | `#E8ECF0` |
| Borders | `#E4E0D8`, `#DAD5CB` |
| Copper accent | `#A5553A` (tiny accents only) |

Fonts:
- Newsreader (serif): headings, narrative sentence and names.
- Inter: UI and data.
