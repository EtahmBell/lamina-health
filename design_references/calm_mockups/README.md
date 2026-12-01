# Lamina calm mockups (Nov 29, 2026)

These replace `design_references/new_mockups/` as the visual target. The quiet-agent structure stays the same: top nav Home / Patients / Activity, one Lamina conversation, true stages. What changes is **how much is shown at once**.

Each file is a design-canvas artboard (`.dc.html`). The `support.js` runtime only exists on the canvas, so read them as source. The markup and inline styles show layout, spacing, type and copy, and the `<script>` at the bottom of each file holds the sample data and interactions. The live, clickable versions are on the canvas (boards 14–20).

## Screens

| File | Canvas board | What it shows |
|---|---|---|
| `calm_mockup_1_web_home.html` | 14 | Home: greeting, one-sentence narrative, Needs you (3 rows), "Also waiting" line, Moving without you, agent footer. Ask bar at the bottom. |
| `calm_mockup_2_web_conversation_panel.html` | 15 | Home with the conversation panel open: it slides in from the right (440 px) and the page shifts left. |
| `calm_mockup_3_web_fit_questions_popup.html` | 16 | Fit questions as a pop-up over Home, one at a time. |
| `calm_mockup_4_web_see_all_popup.html` | 20 | "See all 8": every waiting item in a pop-up, grouped. |
| `calm_mockup_5_web_patients.html` | 17 | Patients: plain search, tabs Your move / Waiting on others / Closed, roomy rows. Same ask bar and panel. |
| `calm_mockup_6_web_activity.html` | 18 | Activity: summary sentence, four numbers, Today, then folded days. |
| `calm_mockup_7_mobile_home.html` | 19 | Mobile Home: same rules, ask bar pinned above the tab bar. |

## Calm principles (the point of this round)

1. **Show less, hide nothing.** Every item stays reachable in one click: "See all", a folded section, a tab, a pop-up or "Based on N sources".
2. **Three at most.** Home shows the top three Needs-you items. Everything else is one line ("Also waiting: 4 fit questions and your agent's readiness review") plus "See all".
3. **Group similar items.** Four fit questions are one entry, answered one at a time in a pop-up.
4. **Pop-ups over the page, not new pages**, for short tasks (fit questions, see all). The page stays visible behind them.
5. **One small ask bar, always at the bottom.** Sending opens the conversation as a side panel; the page shifts left smoothly; close it to slide back.
6. **Two lines per row:** a serif name, then one short sans-serif reason. Never repeat the status in a third line.
7. **Plain rows** with hairline dividers, no card around Needs you, clear **Later** (outlined) and **Review** (filled) pill buttons.
8. **Fade up on load:** the greeting, then the narrative, then rows 100 ms apart. Only on first load, never on refetch. Turned off under `prefers-reduced-motion`.
9. **No right-hand rail.** One centred column (about 720 px on Home, 760 px on Patients and Activity).
10. **Typography from the old version.** Use serif for headings, patient names, narrative sentences and both chat inputs, and sans-serif for nav, details and buttons. The letter-spaced uppercase **LAMINA** wordmark comes back. (The mockups use Newsreader as a stand-in; the build must use the exact fonts and sizes from the old app on `main`.)

## Tokens (unchanged)

| Token | Value |
|---|---|
| Ground | `#F6F4EF` |
| Surfaces | `#FBFAF7` / `#FFFFFF` |
| Ink | `#1C2430` |
| Body | `#3E4652` |
| Secondary | `#5A6270` |
| Slate | `#34475B` |
| Tint | `#E8ECF0` |
| Borders | `#E4E0D8` / `#DAD5CB`, with `#EEEAE3` for row dividers |
| Copper | `#A5553A`, a tiny accent only: the logo dots and the "received" stage dot |

## Stage dots (Activity)

| Dot | Meaning |
|---|---|
| Hollow ring | Prepared · not sent |
| Filled slate | Sent / approved / done |
| Copper | Received |

The label always says the stage in words, so the dot is never the only signal.
