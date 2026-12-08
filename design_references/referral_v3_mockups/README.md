# Lamina mockups: referral page v3, Activity v3 and the type system (Dec 8, 2026)

These build on `agent_mockups` and the calm rules. The files are design-canvas artboards (`.dc.html`): read them as source. Each one's `<script>` holds its sample data and interactions. Canvas boards 40b and 41–43 are the clickable versions.

| File | Board | What it shows |
|---|---|---|
| `v3_mockup_1_referral_page.html` | 40b | **The chosen version.** Referral page: a sticky "On this page" list on the left, sections in the middle, the Next step card on the right. All reading text is in the serif. The facts sit in one panel, the clinical summary has two columns, and the help text is behind a "?" |
| `v3_mockup_1x_referral_page_sans_rejected.html` | 40 | The same page with sans reading text. **Rejected**; kept only for comparison |
| `v3_mockup_2_view_packet_popup.html` | 41 | "View packet": the packet in a pop-up with page tabs and the source line highlighted |
| `v3_mockup_3_correct_popup.html` | 42 | "Correct it" (replaces "Settle"): two choices with their buttons aligned at the bottom |
| `v3_mockup_4_activity.html` | 43 | Activity with the same structure, with Earlier this week shown 10 at a time and the footnote behind a "?". Its rows should use **Reading** (serif) per the type system below; the mockup still shows them in sans |

## The type system: five styles, nothing else

| Style | Font | Used for |
|---|---|---|
| **Title** | Serif, 38 px (32 on phones), 400 | Page titles, the patient's name |
| **Heading** | Serif, 22 px, 400 | Section headings ("Today", "Clinical summary"), card questions, stat numbers, list names |
| **Reading** | Serif, 17 px, 400, line-height 1.55 | All content people read: reasons, referrer notes, facts and values, clinical summary items, list-row text, history and activity lines, the narrative sentence, chat answers, the ask bar and chat inputs |
| **Interface** | Sans, 15 px, 400 (500 for selected) | Things you click or operate: buttons, pills, filters, tabs, side navigation, links that act like controls, form fields other than the chat inputs |
| **Small** | Sans, 13 px, 400, secondary colour | Field labels ("Urgency"), times, metadata, labels under numbers, footnotes, "?" tooltips |

Rules:
- No uppercase letter-spaced labels anywhere. No italics.
- Hierarchy within a style comes from colour only: ink `#1C2430`, body `#3E4652`, secondary `#5A6270`.
- The serif carries the content; the sans quietly runs the interface.
