-- ux-agent: an optional link from a statement to the broader statement it narrows ("More specific"),
-- stored on the rule VERSION that holds both statements. NULL means no statement in this version
-- refines another (every existing row): the Rules page then shows its statements flat in their
-- section. Set only when the physician confirms it (the Edit rule pop-up) or when a confirmed
-- exception names a statement of the same referral type. Part of the version's content, so it is
-- immutable like the rest of it (a change is a new version). Mirrors the SQLite store.
ALTER TABLE physician_referral_preferences ADD COLUMN refines_json TEXT;
CREATE TRIGGER referral_preferences_refines_immutable
  BEFORE UPDATE OF refines_json ON physician_referral_preferences
  FOR EACH ROW WHEN (OLD.scope = 'practice')
  EXECUTE FUNCTION lamina_forbid('practice rule content is immutable; create a new version');
