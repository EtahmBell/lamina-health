# Lamina mockups: referral v2, Your agent, menu and settings (Nov 30, 2026)

These mockups follow the calm rules and shell in `design_references/calm_mockups/`. For the referral page, they replace the Next step placement in `design_references/referral_mockups/`; that page's sections and order stay the same.

The files are design-canvas artboards (`.dc.html`): read them as source. Each one's `<script>` holds its sample data and interactions. Canvas boards 26–36 are the clickable versions.

## Screens

| File | Board | What it shows |
|---|---|---|
| `agent_mockup_01_referral_card_right.html` | 26 | Referral page: a compact Next step card on the **right**, 300 px and sticky. Sections on the left. |
| `agent_mockup_02_referral_chat_tray.html` | 27 | Chat open: the card leaves the page and becomes a **"Next step" tray above the chat input**. It collapses to one line and expands to the same card. |
| `agent_mockup_03_referral_front_desk.html` | 28 | The same card for Front desk on a partial reply. **Open the reply** is the main button. |
| `agent_mockup_04_home_review_popup.html` | 29 | Home: **Review opens a pop-up** with the decision card, the reason, three packet facts and "Open full referral". |
| `agent_mockup_05_agent_overview.html` | 30 | Your agent → Overview: "Your agent is matching you…" with the dot row, one tinted "Waiting for you" row, then Referrals you take. No stacked cards. |
| `agent_mockup_06_agent_rules.html` | 31 | Rules: search, then one card per referral type, with labelled sections and more specific rules under the rule they narrow. Every rule has Edit. |
| `agent_mockup_07_rule_edit_popup.html` | 32 | The Edit rule pop-up: text, where it applies, use count, Save (new version), Retire. |
| `agent_mockup_08_agent_capabilities.html` | 33 | Capabilities: one card each with an Off / Shadow / On switch. **On is earned** per referral type and stays locked until then. Details opens a pop-up. |
| `agent_mockup_09_public_agent_tab.html` | 34 | Public agent tab: what it shares and Publish on the left; a full "Talk to it as a referring office" chat on the right. |
| `agent_mockup_10_account_menu.html` | 35 | Account menu: Your agent, Network, Settings, then the name, practice and Sign out. |
| `agent_mockup_11_settings_popup.html` | 36 | Settings in one pop-up: You / Practice / Team / Sign-in and security. |
| `agent_mockup_12_where_it_differed_popup.html` | 37 | "Where it differed from you": only differences, grouped, plus one question ("Is there a rule here?"). |
| `agent_mockup_13_capability_details_popup.html` | 38 | Capability details, lighter: status and Turn on first, will / won't, the 3 latest drafts, a footnote. |
| `agent_mockup_14_teach_via_ask_bar.html` | 39 | Teaching a rule through the ask bar: the panel shows the proposed rule with Confirm / Edit. |

## The Next step card (the same component everywhere)

It contains, in order:
1. the stage, with its dot;
2. one question, in serif;
3. one Lamina line ("Lamina: accept · routine · in-person.") with a **Why** link;
4. a conflict line, only if there is one ("Visit type differs from your newer rule. **Settle**");
5. the main button at full width;
6. two secondary buttons side by side.

It appears on the page (right side), in the chat tray, and in the Home pop-up.

## Information map

- **Top nav:** Home · Patients · Activity.
- **Avatar menu:** Your agent · Network · Settings · Sign out.
- **Your agent:** Overview · Rules · Capabilities · Public agent.
- **Settings (pop-up):** You · Practice · Team · Sign-in and security.
- **Off the menu:**
  - Received documents: staff reach it from Home tasks and Activity's Documents filter.
  - Pilot metrics: an internal operator page, not for practices.

## Rules for the public agent

It answers only from what the physician publishes. It never shares urgency signals, "always comes to you" rules, anything unconfirmed, or anything about patients. When something isn't published, it says so and gives the office's number.
