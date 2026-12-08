"""Your agent Overview wording and two-step sign-in polish (pilot). Synthetic data only.

* Display wording: a learning question names the referral type; "always comes to you" rules read as one
  clean phrase in a type's summary. The stored text never changes.
* "Trust this computer for 12 hours": a browser-held P-256 key; a session without a fresh code (aal1) is
  accepted only with that browser's fresh proof, for the same account, inside the window; it expires,
  signing out ends it, "sign out everywhere" ends every trust, and grants and ends are audited.
"""

from __future__ import annotations

import json
import sqlite3
import time

import jwt
import pytest
from cryptography.hazmat.primitives.asymmetric import ec
from jwt.algorithms import ECAlgorithm

from backend.pilot import accounts as accounts_module
from backend.pilot.learning import question_display
from backend.pilot.statements import always_sentence
from tests.test_pilot_foundation import Pilot, pilot  # noqa: F401
from tests.test_pilot_onboarding import _h

HEADER = "X-Lamina-Browser-Proof"


# ------------------------------------------------------------------ wording (display only)


def test_learning_questions_name_the_referral_type() -> None:
    stored = ("You’ve changed Osteoporosis referrals to an in-person visit 2 times. "
              "Should I treat an in-person visit as your default for this type?")
    assert question_display(stored) == ("You’ve changed osteoporosis referrals to in-person twice. "
                                        "Should in-person be your default for osteoporosis referrals?")
    assert question_display(stored.replace("2 times", "3 times")).startswith("You’ve changed osteoporosis referrals to in-person 3 times.")
    optional = ("You accepted 3 Diabetes management referrals without “Recent HbA1c”. "
                "Should it be optional (helpful, not required) for this type?")
    assert question_display(optional).endswith("for diabetes management referrals?")
    # An acronym keeps its capitals; an unrecognised question is shown as stored.
    assert "for PCOS referrals?" in question_display(stored.replace("Osteoporosis", "PCOS"))
    assert question_display("Should I treat it as required before review?") == "Should I treat it as required before review?"
    for text in (question_display(stored), question_display(optional)):
        assert "this type" not in text


def test_always_comes_to_you_reads_as_one_clean_phrase() -> None:
    assert always_sentence(["Nodules in pregnancy"]) == "Nodules in pregnancy always come to you."
    assert always_sentence(["I decide nodules in pregnancy myself"]) == "Nodules in pregnancy always come to you."
    assert always_sentence(["Nodules in pregnancy (even when everything else is complete)"]) == \
        "Nodules in pregnancy always come to you, even when everything else is complete."
    assert always_sentence(["Nodules in pregnancy", "Even when everything else is complete"]) == \
        "Nodules in pregnancy always come to you, even when everything else is complete."
    assert always_sentence(["Any patient under 18"]) == "Any patient under 18 always comes to you."
    assert always_sentence(["Thyroid cancer", "pregnant patients"]) == "Thyroid cancer and pregnant patients always come to you."
    # Staff read about the physician; something that isn't a phrase keeps the plain list form.
    assert always_sentence(["Nodules in pregnancy"], "Dr. Testwell") == "Nodules in pregnancy always go to Dr. Testwell."
    assert always_sentence(["Call me if stridor"]) == "Always comes to you: Call me if stridor."


# ------------------------------------------------------------------ trusted browsers


class Browser:
    """A browser's key pair (the private half stays here, as WebCrypto keeps it non-extractable)."""

    def __init__(self) -> None:
        self.key = ec.generate_private_key(ec.SECP256R1())
        self.id: str | None = None

    def public_jwk(self) -> dict:
        return json.loads(ECAlgorithm.to_jwk(self.key.public_key()))

    def proof(self, user_id: str, *, at: float | None = None, kid: str | None = "self") -> str:
        headers = {"typ": "lamina-browser-proof"}
        if kid:
            headers["kid"] = self.id if kid == "self" else kid
        return jwt.encode({"sub": user_id, "iat": int(time.time() if at is None else at)}, self.key, algorithm="ES256", headers=headers)


def _trust(pilot: Pilot, browser: Browser, token: str = "user-a", user_id: str = "user-a"):
    response = pilot.client.post("/api/me/practice/trusted-browser", headers=_h(token),
                                 json={"public_key": browser.public_jwk(), "proof": browser.proof(user_id, kid=None)})
    if response.status_code == 201:
        browser.id = response.json()["id"]
    return response


def _get(pilot: Pilot, path: str, token: str, proof: str | None = None):
    headers = {**_h(token), **({HEADER: proof} if proof else {})}
    return pilot.client.get(path, headers=headers)


def _events(pilot: Pilot, event_type: str) -> list[dict]:
    return pilot.store.events(event_type=event_type)


def test_trust_is_granted_only_after_a_real_code_check_and_is_audited(pilot: Pilot) -> None:
    pilot.ready_physician()
    browser = Browser()
    # A session that hasn't passed TOTP can't make itself trusted.
    assert _trust(pilot, browser, "user-a-aal1").status_code == 403
    # A key without proof of possession (signed by another key) is refused.
    other = Browser()
    forged = pilot.client.post("/api/me/practice/trusted-browser", headers=_h("user-a"),
                               json={"public_key": browser.public_jwk(), "proof": other.proof("user-a", kid=None)})
    assert forged.status_code == 422
    # A private key is never accepted.
    leaky = {**browser.public_jwk(), "d": "AAAA"}
    assert pilot.client.post("/api/me/practice/trusted-browser", headers=_h("user-a"),
                             json={"public_key": leaky, "proof": browser.proof("user-a", kid=None)}).status_code == 422
    granted = _trust(pilot, browser)
    assert granted.status_code == 201, granted.text
    window = (time.mktime(time.strptime(granted.json()["expires_at"][:19], "%Y-%m-%dT%H:%M:%S")) - time.mktime(time.gmtime()))
    assert 11.9 * 3600 < window <= 12 * 3600 + 5
    events = _events(pilot, "browser_trust_granted")
    assert len(events) == 1 and events[0]["actor"] == "user:user-a"
    metadata = json.loads(events[0]["metadata_json"]) if "metadata_json" in events[0] else events[0]["metadata"]
    assert metadata["trusted_browser_id"] == browser.id and metadata["hours"] == 12
    assert set(metadata) == {"trusted_browser_id", "hours", "expires_at"}, "the event never carries the key"


def test_while_trusted_only_that_browser_skips_the_code(pilot: Pilot) -> None:
    pilot.ready_physician()
    browser = Browser()
    assert _trust(pilot, browser).status_code == 201
    # A later sign-in on this browser (aal1, no code) with its fresh proof gets in...
    assert _get(pilot, "/api/me/practice/referrals", "user-a-aal1", browser.proof("user-a")).status_code == 200
    status = _get(pilot, "/api/me/practice/status", "user-a-aal1", browser.proof("user-a")).json()
    assert status["account"]["mfa_verified"] is True and status["next_step"] != "mfa"
    assert status["account"]["trusted_browser"]["expires_at"]
    # ... but never without the proof (any other browser, or the API alone),
    assert _get(pilot, "/api/me/practice/referrals", "user-a-aal1").status_code == 403
    assert _get(pilot, "/api/me/practice/status", "user-a-aal1").json()["next_step"] == "mfa"
    # never with another browser's key claiming this browser's id,
    impostor = Browser()
    assert _get(pilot, "/api/me/practice/referrals", "user-a-aal1", impostor.proof("user-a", kid=browser.id)).status_code == 403
    # never for another account (the proof names user-a; user-b's session can't borrow it),
    assert _get(pilot, "/api/me/practice/referrals", "user-b-aal1", browser.proof("user-a")).status_code == 403
    refused = _get(pilot, "/api/me/practice/referrals", "user-b-aal1", browser.proof("user-b"))
    assert refused.status_code == 403 and refused.json()["detail"]["code"] == "mfa_required"
    # and never with a stale (replayed) proof.
    stale = browser.proof("user-a", at=time.time() - 10 * 60)
    assert _get(pilot, "/api/me/practice/referrals", "user-a-aal1", stale).status_code == 403
    # Operator and onboarding routes use the same check.
    assert _get(pilot, "/api/internal/pilot-physicians", "admin-aal1", browser.proof("admin")).status_code == 403


def test_trust_expires_after_twelve_hours_and_the_end_is_audited(pilot: Pilot, monkeypatch: pytest.MonkeyPatch) -> None:
    pilot.ready_physician()
    browser = Browser()
    assert _trust(pilot, browser).status_code == 201
    later = time.time() + 12 * 3600 + 1
    monkeypatch.setattr(accounts_module.time, "time", lambda: later)
    assert _get(pilot, "/api/me/practice/referrals", "user-a-aal1", browser.proof("user-a", at=later)).status_code == 403
    ended = _events(pilot, "browser_trust_ended")
    assert len(ended) == 1
    metadata = json.loads(ended[0]["metadata_json"]) if "metadata_json" in ended[0] else ended[0]["metadata"]
    assert metadata == {"trusted_browser_id": browser.id, "reason": "expired"}
    # Ended once: asking again doesn't record a second end.
    _get(pilot, "/api/me/practice/referrals", "user-a-aal1", browser.proof("user-a", at=later))
    assert len(_events(pilot, "browser_trust_ended")) == 1


def test_signing_out_ends_the_trust_and_sign_out_everywhere_ends_every_trust(pilot: Pilot) -> None:
    pilot.ready_physician()
    here, laptop = Browser(), Browser()
    assert _trust(pilot, here).status_code == 201 and _trust(pilot, laptop).status_code == 201
    # "Sign out" on this browser (its proof says which) ends this trust only.
    ended = pilot.client.delete("/api/me/practice/trusted-browser", headers={**_h("user-a-aal1"), HEADER: here.proof("user-a")})
    assert ended.status_code == 200 and ended.json() == {"ended": True}
    assert _get(pilot, "/api/me/practice/referrals", "user-a-aal1", here.proof("user-a")).status_code == 403
    assert _get(pilot, "/api/me/practice/referrals", "user-a-aal1", laptop.proof("user-a")).status_code == 200
    # Without a valid proof, signing out changes nothing.
    assert pilot.client.delete("/api/me/practice/trusted-browser", headers=_h("user-a")).json() == {"ended": False}
    # "Sign out everywhere" ends every other trust too (and old sessions stop working).
    assert pilot.post("/api/me/practice/sessions/revoke-all", "user-a", {}).status_code == 200
    reasons = []
    for event in _events(pilot, "browser_trust_ended"):
        metadata = json.loads(event["metadata_json"]) if "metadata_json" in event else event["metadata"]
        reasons.append(metadata["reason"])
    assert sorted(reasons) == ["signed_out", "signed_out_everywhere"]
    time.sleep(1.1)  # a session issued after the revocation
    assert _get(pilot, "/api/me/practice/referrals", "user-a-aal1", laptop.proof("user-a")).status_code == 403


def test_a_trusted_browsers_key_and_window_are_fixed(pilot: Pilot) -> None:
    pilot.ready_physician()
    browser = Browser()
    assert _trust(pilot, browser).status_code == 201
    with pilot.store._connect() as db, pytest.raises(sqlite3.DatabaseError):
        db.execute("UPDATE pilot_trusted_browsers SET expires_at = '2099-01-01T00:00:00+00:00' WHERE id = ?", (browser.id,))
    with pilot.store._connect() as db, pytest.raises(sqlite3.DatabaseError):
        db.execute("UPDATE pilot_trusted_browsers SET public_key_jwk = '{}' WHERE id = ?", (browser.id,))
