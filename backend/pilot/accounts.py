"""Accounts and access for the pilot (go-live prep, run 1).

* Sessions. Every pilot request runs on a verified Supabase session. Sessions issued before an
  account's `sessions_revoked_at` are refused: "sign out everywhere", deactivation and an MFA
  reset all set it. (Supabase revokes refresh tokens on a global sign-out; this closes the gap
  for access tokens that haven't expired yet.)
* MFA. Every pilot user must pass a second factor (TOTP via Supabase): the access token must say
  `aal2`. A factor verified before an operator MFA reset no longer counts. Lamina records the
  first time it sees an account pass MFA (`mfa_enrolled`), and again after a reset.
* Trusted browsers ("Trust this computer for 12 hours", off by default). After a real TOTP check
  (`aal2`) a person may trust THIS browser: it creates a non-extractable P-256 key (WebCrypto), and
  Lamina stores only the public key, for 12 hours. A later session of the same account that hasn't
  passed TOTP (`aal1`, e.g. after the idle sign-out) counts as two-step verified only when the request
  carries a fresh proof (a compact ES256 JWS over the account id and the time, within 2 minutes)
  signed by that key. Another browser has no key, an API client has no key, and a stolen access token
  without the key is still `aal1`: neither gets past MFA. Signing out ends the trust; "sign out
  everywhere", deactivation and an MFA reset end every trust (sessions_revoked_at after the grant).
  Grants and ends are pilot_events (`browser_trust_granted`, `browser_trust_ended`).
* Recovery. Only the member can ask for a lost-authenticator reset, from their own signed-in
  (password) session; only a Lamina operator can complete it, never for themselves. A practice
  admin can neither ask for nor approve a reset, so an admin can't take over a member's account.
* New practices are invite-only: an operator invitation (bound to an email and an NPI) or an
  operator-approved request (the existing pilot approval of a confirmed physician identity).

Nothing here logs or returns tokens, invitation links or credentials, except the one response
that hands a newly created invitation token to the person who created it.
"""

from __future__ import annotations

import json
import re
import time
from datetime import UTC, datetime, timedelta

import jwt
from jwt.algorithms import ECAlgorithm

from backend.auth import AuthenticatedUser

from .practice import PilotError
from .store import INVITATION_TTL_DAYS, PilotStore, new_id, now_iso

EMAIL_PATTERN = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def normalize_email(value: str | None) -> str | None:
    text = (value or "").strip().casefold()
    return text or None


def valid_email(value: str | None) -> str:
    email = normalize_email(value)
    if not email or not EMAIL_PATTERN.match(email) or len(email) > 254:
        raise PilotError("invalid_email", "Enter a valid email address", 422)
    return email


def _epoch(iso: str | None) -> float | None:
    return datetime.fromisoformat(iso).timestamp() if iso else None


TRUST_HOURS = 12
# A proof is good for 2 minutes either side of the server's clock (the browser signs one per request).
PROOF_LEEWAY_SECONDS = 120
PROOF_HEADER = "X-Lamina-Browser-Proof"
_PROOF_TYPE = "lamina-browser-proof"


def _public_p256_key(jwk: dict) -> tuple[str, object]:
    """Only a PUBLIC P-256 key is accepted (never anything carrying a private part)."""
    if not isinstance(jwk, dict) or jwk.get("kty") != "EC" or jwk.get("crv") != "P-256" or "d" in jwk \
            or not isinstance(jwk.get("x"), str) or not isinstance(jwk.get("y"), str):
        raise PilotError("invalid_browser_key", "This browser's key can't be used", 422)
    clean = {"kty": "EC", "crv": "P-256", "x": jwk["x"], "y": jwk["y"]}
    try:
        return json.dumps(clean, sort_keys=True), ECAlgorithm.from_jwk(json.dumps(clean))
    except (ValueError, TypeError, jwt.PyJWTError) as error:
        raise PilotError("invalid_browser_key", "This browser's key can't be used", 422) from error


def _proof_claims(proof: str, key: object, user_id: str, now: float) -> dict | None:
    """A compact ES256 JWS {typ: lamina-browser-proof} over {sub: the account, iat: now}; None if not valid."""
    try:
        header = jwt.get_unverified_header(proof)
        if header.get("typ") != _PROOF_TYPE or header.get("alg") != "ES256":
            return None
        claims = jwt.decode(proof, key, algorithms=["ES256"], options={"require": ["sub", "iat"], "verify_iat": False})
    except jwt.PyJWTError:
        return None
    iat = claims.get("iat")
    if claims.get("sub") != user_id or not isinstance(iat, int | float) or abs(now - iat) > PROOF_LEEWAY_SECONDS:
        return None
    return claims


class AccountService:
    def __init__(self, store: PilotStore) -> None:
        self.store = store

    # ---------------------------------------------------------------- sessions

    def check_session(self, user: AuthenticatedUser) -> None:
        revoked = _epoch(self.store.account_security(user.id)["sessions_revoked_at"])
        if revoked is not None and (user.issued_at is None or user.issued_at < int(revoked)):
            raise PilotError("session_revoked", "This session has been signed out. Sign in again", 401)

    def mfa_verified(self, user: AuthenticatedUser) -> bool:
        if user.aal != "aal2":
            return False
        reset = _epoch(self.store.account_security(user.id)["mfa_reset_at"])
        return reset is None or (user.issued_at is not None and user.issued_at >= int(reset))

    def require_mfa(self, user: AuthenticatedUser, browser_proof: str | None = None) -> None:
        if not self.second_factor_ok(user, browser_proof):
            raise PilotError("mfa_required", "Finish two-step sign-in to continue", 403)
        self.note_mfa(user)

    def second_factor_ok(self, user: AuthenticatedUser, browser_proof: str | None) -> bool:
        """This session passed TOTP (`aal2`), or it comes from a browser trusted within the last 12 hours."""
        return self.mfa_verified(user) or self.trusted_browser(user, browser_proof) is not None

    # ---------------------------------------------------------- trusted browsers

    def trusted_browser(self, user: AuthenticatedUser, proof: str | None, *, now: float | None = None) -> dict | None:
        """The open trust this proof shows, or None. Never trusts on the strength of a header alone: the
        proof must verify against the stored public key, name this account and be fresh, and the trust must
        still be in its window, unended, and granted after any sign-out-everywhere / MFA reset."""
        if not proof or len(proof) > 2048:
            return None
        try:
            browser_id = jwt.get_unverified_header(proof).get("kid")
        except jwt.PyJWTError:
            return None
        row = self.store.trusted_browser(browser_id) if isinstance(browser_id, str) and browser_id else None
        if not row or row["user_id"] != user.id or row["ended_at"]:
            return None
        clock = time.time() if now is None else now
        _, key = _public_p256_key(json.loads(row["public_key_jwk"]))
        if _proof_claims(proof, key, user.id, clock) is None:
            return None
        if clock >= _epoch(row["expires_at"]):
            self._end_trust(row, "expired")
            return None
        security = self.store.account_security(user.id)
        revoked = max(filter(None, (_epoch(security["sessions_revoked_at"]), _epoch(security["mfa_reset_at"]))), default=None)
        if revoked is not None and revoked >= _epoch(row["granted_at"]):
            self._end_trust(row, "sessions_revoked")
            return None
        return row

    def trust_browser(self, user: AuthenticatedUser, public_key: dict, proof: str) -> dict:
        """After a real TOTP check only (never from a session that is itself trusted): trust this browser
        for 12 hours. The proof (signed by the new key) shows the browser holds the private half."""
        if not self.mfa_verified(user):
            raise PilotError("mfa_required", "Enter a code from your authenticator app first", 403)
        stored, key = _public_p256_key(public_key)
        if _proof_claims(proof, key, user.id, time.time()) is None:
            raise PilotError("invalid_browser_proof", "This browser couldn't prove it holds its key", 422)
        granted = datetime.now(UTC).replace(microsecond=0)
        row = {"id": new_id("tb"), "user_id": user.id, "public_key_jwk": stored, "granted_at": granted.isoformat(),
               "expires_at": (granted + timedelta(hours=TRUST_HOURS)).isoformat()}
        membership = self.store.membership_for_user(user.id)
        self.store.add_trusted_browser(row, {
            "event_type": "browser_trust_granted", "actor": f"user:{user.id}",
            "practice_id": membership["practice_id"] if membership else None,
            "metadata": {"trusted_browser_id": row["id"], "hours": TRUST_HOURS, "expires_at": row["expires_at"]}})
        return {"id": row["id"], "expires_at": row["expires_at"]}

    def end_browser_trust(self, user: AuthenticatedUser, proof: str | None) -> dict:
        """Signing out on a trusted browser ends its trust (it needs a code next time)."""
        row = self.trusted_browser(user, proof)
        return {"ended": bool(row) and self._end_trust(row, "signed_out")}

    def _end_trust(self, row: dict, reason: str) -> bool:
        membership = self.store.membership_for_user(row["user_id"])
        actor = f"user:{row['user_id']}" if reason in {"signed_out", "signed_out_everywhere"} else "system:trusted_browser"
        return self.store.end_trusted_browser(row["id"], reason, {
            "event_type": "browser_trust_ended", "actor": actor, "autonomy": "human" if actor.startswith("user:") else "automatic",
            "practice_id": membership["practice_id"] if membership else None,
            "metadata": {"trusted_browser_id": row["id"], "reason": reason}})

    def trust_view(self, user: AuthenticatedUser, proof: str | None) -> dict | None:
        row = self.trusted_browser(user, proof)
        return {"expires_at": row["expires_at"]} if row else None

    def note_mfa(self, user: AuthenticatedUser) -> None:
        """Audit: the first session that passed MFA (and the first again after a reset)."""
        if not self.mfa_verified(user):
            return
        security = self.store.account_security(user.id)
        if security["mfa_enrolled_at"]:
            return  # (an operator reset clears it, so the next MFA session is a re-enrollment)
        membership = self.store.membership_for_user(user.id)
        self.store.set_account_security(user.id, mfa_enrolled_at=now_iso(), event={
            "event_type": "mfa_reenrolled" if security["mfa_reset_at"] else "mfa_enrolled", "actor": f"user:{user.id}",
            "practice_id": membership["practice_id"] if membership else None, "metadata": {"method": "totp"}})

    def revoke_all_sessions(self, user: AuthenticatedUser) -> dict:
        """"Sign out everywhere": every session issued up to now stops working at once."""
        now = now_iso()
        membership = self.store.membership_for_user(user.id)
        self.store.set_account_security(user.id, sessions_revoked_at=now, event={
            "event_type": "signed_out_everywhere", "actor": f"user:{user.id}",
            "practice_id": membership["practice_id"] if membership else None})
        for row in self.store.open_trusted_browsers(user.id):
            self._end_trust(row, "signed_out_everywhere")
        return {"revoked_at": now}

    # ----------------------------------------------------------------- recovery

    def recovery_view(self, user_id: str) -> dict | None:
        row = self.store.fetch_one(
            "SELECT status, created_at, decided_at FROM mfa_recovery_requests WHERE user_id = ? "
            "ORDER BY created_at DESC LIMIT 1", (user_id,))
        return dict(row) if row else None

    def request_recovery(self, user: AuthenticatedUser, reason: str | None) -> dict:
        """The member (signed in with their password, without their authenticator) asks Lamina to
        reset two-step sign-in. Nothing changes until an operator completes it."""
        membership = self.store.membership_for_user(user.id)
        self.store.open_recovery_request(user.id, membership["practice_id"] if membership else None,
                                         (reason or "").strip()[:500] or None)
        return self.recovery_view(user.id) or {}

    def recovery_queue(self) -> list[dict]:
        return self.store.fetch_all(
            "SELECT id, user_id, practice_id, reason, status, created_at FROM mfa_recovery_requests "
            "WHERE status = 'open' ORDER BY created_at")

    def decide_recovery(self, operator: AuthenticatedUser, request_id: str, decision: str, note: str | None) -> dict:
        text = (note or "").strip()
        if not text:
            raise PilotError("note_required", "Record how the member's identity was checked", 422)
        row = self.store.fetch_one("SELECT * FROM mfa_recovery_requests WHERE id = ?", (request_id,))
        if not row or row["status"] != "open":
            raise PilotError("request_unavailable", "This recovery request is not open", 404)
        if row["user_id"] == operator.id:
            raise PilotError("self_decision_forbidden", "You can't reset your own two-step sign-in", 403)
        decided = self.store.decide_recovery_request(
            request_id, "completed" if decision == "complete" else "declined", f"user:{operator.id}", text[:500])
        return {"id": request_id, "status": (decided or {}).get("status"),
                # The authenticator itself lives in Supabase: the operator removes it there.
                "next": "Remove the member's authenticator in the Supabase dashboard (Authentication → Users → "
                        "the member → MFA factors). Their sessions are already signed out; at their next sign-in "
                        "they set up a new authenticator."
                if decision == "complete" else None}

    # ---------------------------------------------- new-practice (access) invitations

    def create_access_invitation(self, operator: AuthenticatedUser, email: str, npi: str, note: str | None) -> dict:
        address = valid_email(email)
        digits = "".join(ch for ch in npi if ch.isdigit())
        if len(digits) != 10:
            raise PilotError("invalid_npi", "Enter the physician's 10-digit NPI", 422)
        invitation, token = self.store.create_access_invitation(
            email=address, npi=digits, note=(note or "").strip()[:300] or None, actor=f"user:{operator.id}")
        return {**self._access_view(invitation), "token": token}  # the token is returned this once

    def access_invitations(self) -> list[dict]:
        return [self._access_view(row) for row in self.store.fetch_all(
            "SELECT * FROM pilot_access_invitations ORDER BY created_at DESC")]

    def revoke_access_invitation(self, operator: AuthenticatedUser, invitation_id: str) -> None:
        if not self.store.revoke_access_invitation(invitation_id, f"user:{operator.id}"):
            raise PilotError("invitation_unavailable", "This invitation is no longer pending", 404)

    @staticmethod
    def _access_view(row: dict) -> dict:
        now = now_iso()
        state = ("approved" if row["approved_at"] else "accepted" if row["accepted_at"] else
                 "revoked" if row["revoked_at"] else "expired" if row["expires_at"] <= now else "pending")
        return {"id": row["id"], "email": row["email"], "npi": row["npi"], "note": row["note"], "state": state,
                "created_at": row["created_at"], "expires_at": row["expires_at"], "ttl_days": INVITATION_TTL_DAYS}
