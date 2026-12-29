# The quiet style

Home's look, written down so every pilot page can use it: calm, small, airy, one idea at a time.
The tokens and classes live in one stylesheet, `frontend/src/quiet/quiet.css`, loaded last in a pilot
build (`quiet/styles.ts`). The classic demo build never loads it.

These pages use it today: Home, the full Needs-you list, Patients, Activity and the four Your agent tabs.
All of them sit in the shared page frame (`quiet/PageFrame.tsx`, `quiet/frame.css`): a 600px column,
the title in the same place, and the floating ask bar. The audit of the other pages is in
`ui-review/quiet-style/AUDIT.md`.

## Type: only these

| Name | Use | Style | Token / class |
|---|---|---|---|
| Title | the page title, one per page | serif 36 (30 on phones) | `--frame-title-size`, `PageFrame` |
| Lead | at most one opening sentence per page (Home's narrative) | serif 19, a grey tail allowed | `--qs-lead-size`, `.qs-lead` (`.qs-tail`) |
| Label | section headings ("NEEDS YOU · 7") | sans 11 / 500, uppercase, letter-spacing .1em, grey `#5A6270`, a hairline under it | `--qs-label-size`, `.qs-head` > `.qs-label` |
| Row title | names, rule groups, capability names | sans 15 / 500 | `--qs-row-size`, `.qs-row-title` |
| Body | everything else you read: rule text, descriptions, reasons | sans 13.5 | `--qs-body-size`, `.qs-body` |
| Small | secondary lines, counts, metadata | sans 12.5, grey | `--qs-small-size`, `.qs-small`, `.qs-row-sub`, `.qs-row-meta` |
| Footnote | footnotes | sans 11.5, quiet grey | `--qs-foot-size`, `.qs-foot` |
| Number | stat figures only | serif 28 | `--qs-number-size`, `.qs-number` |
| Tab | page sub-tabs, filters, the search field | sans 13 | `--qs-tab-size`, `.qs-tab`, `.qs-search` |

Rules:

- No other sizes. The top bar keeps its own sizes (nav 13, avatar 12) and so does the ask bar (14).
- No italics.
- No serif body paragraphs: the serif is only for the Title, the Lead and Numbers.
- At most one Lead per page.

Two checks enforce this:

- `frontend/test/typeSystem.test.mjs` allows `var(--qs-…-size)` in any pilot stylesheet. The sizes are defined only in `quiet.css`, and the only uppercase or letter-spaced selectors are `.qs-label`, Home's label and the wordmark.
- `e2e/specs/21-type-system-v3.spec.ts` measures every framed page at 1440. Inside `.page-frame` only the sizes above are allowed.

## Spacing

Use Home's steps only: 4, 8, 12, 16, 28, 40 (`--qs-space-1` … `--qs-space-6`).

| Between | Space |
|---|---|
| Title → the line under it | 10 (the frame) |
| The pill → sub-tabs | 28 |
| Sub-tabs → the first content | 28 |
| Label → first row | 6 (the hairline's padding) |
| Section → section | 40 (`.qs-section`) |
| Row padding | 14 vertical, 12 horizontal, the row reaching 12px past the column so the hover tint has room |

## Components

- **Row** (`.qs-rows` > `li` > `.qs-row`):
  - a hairline divider (`::after`) and 14px padding;
  - `.qs-row-text` holds a `.qs-row-title` and a `.qs-row-sub`; `.qs-row-meta` or `.qs-row-actions` sits on the right;
  - when the whole row opens something, it is an `a.qs-row`, a `button.qs-row` or a `.qs-row.qs-opens`, with the hover tint and "›" in the meta.
- **Buttons** (`.qs-button`):
  - boxy, radius 7, 12.5px, padding 6px 13px;
  - Later or secondary: white with a `#DAD5CB` border;
  - `.primary`: `#34475B`, at least 80px wide, so every Later lines up;
  - never pill-shaped (`calm-pill` and `calm-chip` are boxy now too).
- **Show next** (`.qs-more`): Home's full-width quiet button. Lists show the first few, then "Show next N" (5 on Home and Your agent, 10 on Activity).
- **Link** (`.qs-link`): slate and underlined; `.plain` drops the underline until hover.
- **Tabs** (`.qs-tabs` > `.qs-tab`):
  - sans 13, grey, 24px apart;
  - the active tab (`aria-current="page"`, `aria-pressed` or `aria-selected`) is dark with a 1px underline, like the main nav;
  - never filled chips.
- **Segmented control** (`.qs-seg`): 28px tall, 12.5px, radius 7; the pressed segment is slate.
- **Tooltip for a locked option** (`.qs-tip-host` / `.qs-tip`): the reason shows on hover, focus or a tap (`.open`), never as a permanent line.
- **Search field** (`.qs-search`): 36px tall, 13px text, radius 8.
- **The pill under a title** (`.qs-pill`, `.qs-pill-dot`, `.hollow`): Home's "Keeping watch", reused for Your agent's mode.
- **One quiet panel** (`.qs-panel`): only for a true pop-up or one focused panel (the public agent's test chat). Lists are never grey cards.
- **Explanations** go behind a small "?" (`HelpTip`, 18px on framed pages). One short Small line under a title is fine.
- **A quiet action on hover** (`.qs-reveal`): shown on hover or focus, always shown on touch screens (`@media (hover: none)`). Rules' "Edit" uses it.
- **Rule groups** start collapsed.

## Pages

- **Your agent** (`quiet/AgentPages.tsx`):
  - the header: the title "Your agent" (staff: "Dr. X's agent"), the mode pill, and tabs.
  - **Overview:** one Body match line plus "See where" (the dot strip moved into that pop-up). Then "WAITING FOR YOU · n" rows with a short title (`agentView.shortQuestion`), and Later plus Answer / Review. Then "REFERRALS YOU TAKE": 5 rows, then "Show next 5". Each row opens its group on Rules.
  - **Rules:** the search field and one Small line, with the rest behind "?". Groups are rows, collapsed (`?type=` opens and scrolls to one). Sub-labels are 12.5 sans, rules are Body lines, and Edit appears on hover or focus.
  - **Capabilities:** one Small line plus "?", a status line, and one row per capability with the segmented control. A locked On shows its reason in a tooltip.
  - **Public agent:** "WHAT IT SHARES" as rows, "THE PAGE" settings, and the test chat in one quiet panel.
- **Activity:**
  - four Numbers, with short Small labels under them (`activity.shortNumberLabel`), top-aligned;
  - the filters as tabs;
  - "TODAY" and "EARLIER THIS WEEK · n" Labels;
  - hairline rows: time, a Body sentence, the stage with its dot;
  - a name in capitals ("WHITFIELD, DANA M") reads "Dana M. Whitfield" (`activity.displayNames`, display only);
  - 10 rows, then "Show next 10".
- **Patients:** the search field, tabs, and Home's rows: a sans name with the age in Small, one Small detail line, the status on the right. No card and no initials avatar.
