# Lamina referral page mockups (Nov 29, 2026)

These mockups are the visual target for the referral page. They follow the same calm rules, tokens and shell as `design_references/calm_mockups/`: top nav, the bottom ask bar, and the conversation panel that slides in from the right.

They are design-canvas artboards (`.dc.html`), so read them as source. The `<script>` at the bottom of each file holds the sample data and interactions. Canvas boards 21–25 are the clickable versions.

## Screens

| File | Board | What it shows |
|---|---|---|
| `referral_mockup_1_physician.html` | 21 | The physician's view of Ruth Abernathy: Next step on the left, sticky while the page scrolls; organised sections on the right |
| `referral_mockup_2_settle_correction_popup.html` | 22 | "Settle it": the conflict between a correction and a newer rule, as a pop-up with two choices |
| `referral_mockup_3_why_popup.html` | 23 | "Why Lamina suggests this": plain-language reasoning, with technical details folded away |
| `referral_mockup_4_chat_open_slim_next_step.html` | 24 | Chat open: Next step slims to about 228 px; "Show details" opens the full Next step as a pop-up without closing the chat |
| `referral_mockup_5_front_desk.html` | 25 | Front desk's view of Iris Delacroix: their next step, a checklist with a partial item, requests sent and received |

## Page structure (the same order for every role)

1. **Header:** the name, then "74 · Female · Born Sep 9, 1952", then who referred and how and when it arrived.
2. **Next step** (left, sticky, 320 px):
   - the stage;
   - one plain question;
   - Lamina's suggestion in one line;
   - "Why Lamina suggests this";
   - "One thing to settle first" if there's a conflict;
   - the action buttons, stacked;
   - a one-line footnote and "Then: …".
3. **Reason for referral:** the reason, the referrer's question quoted, urgency, and when it was received.
4. **Clinical summary:** history, medications, recent results and allergies from the referral packet. Every line carries its source page (`p.3`). This is context, not a chart.
5. **Checklist:** what the physician's rule requires, with each item marked received, missing or partly received.
6. **Requests:** what was asked of the referring office and what came back, each at its true stage.
7. **Documents:** page thumbnails and Attach.
8. **Contacts:** referring clinician, fax, patient phone and insurance, as written on the referral.
9. **History:** the last three events, then "Show all".

## Rules

- Corrections, conflicts and reasoning never sit inside Next step. They open as pop-ups.
- Prepared is never shown as sent. "Ask again" prepares a request, and the footnote says nothing goes out until someone sends it.
- When the chat opens, Next step slims instead of disappearing, so its buttons stay usable.
- If the assistant is asked for something that isn't in the packet, it says so, points to the EHR, and offers what it can answer.
