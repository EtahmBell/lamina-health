"""Demo session tokens: no password and no two-step, but bound to ONE demo practice and its 24 hours.

HS256 with LAMINA_DEMO_SESSION_SECRET, issuer `lamina-demo-session`, key id `lamina-demo`. A Supabase
verifier (RS256/ES256 + JWKS) never accepts them. They carry `aal2`, so the pilot's two-step gate is
satisfied, and the account they name belongs to that practice only -- every pilot route derives the
practice from the account (require_practice), so a token can't reach any other practice. Each verify also
checks the demo practice is still live: "Start over" and expiry end a token before its `exp`.
"""

from __future__ import annotations

from datetime import UTC, datetime

import jwt

from backend.auth import AuthenticatedUser, AuthenticationError, TokenVerifier

ISSUER = "lamina-demo-session"
KEY_ID = "lamina-demo"
AUDIENCE = "authenticated"


def issue(secret: str, *, user_id: str, practice_id: str, role: str, expires_at: datetime) -> str:
    now = int(datetime.now(UTC).timestamp())
    claims = {"iss": ISSUER, "aud": AUDIENCE, "sub": user_id, "aal": "aal2", "iat": now,
              "exp": int(expires_at.timestamp()), "practice": practice_id, "role": role}
    return jwt.encode(claims, secret, algorithm="HS256", headers={"kid": KEY_ID})


def is_demo_token(token: str) -> bool:
    try:
        return jwt.get_unverified_header(token).get("kid") == KEY_ID
    except jwt.PyJWTError:
        return False


def decode(secret: str, token: str) -> dict:
    try:
        return jwt.decode(token, secret, algorithms=["HS256"], audience=AUDIENCE, issuer=ISSUER,
                          options={"require": ["exp", "iat", "sub", "iss", "aud"]})
    except jwt.PyJWTError as error:
        raise AuthenticationError("Demo session is invalid or has ended") from error


class DemoSessionVerifier:
    """Demo tokens (by key id) are checked here; any other token goes to the normal verifier."""

    def __init__(self, primary: TokenVerifier, secret: str, live) -> None:
        self.primary = primary
        self.secret = secret
        self.live = live  # (practice_id, user_id) -> bool

    def verify(self, token: str) -> AuthenticatedUser:
        if not is_demo_token(token):
            return self.primary.verify(token)
        claims = decode(self.secret, token)
        if not self.live(str(claims.get("practice") or ""), str(claims["sub"])):
            raise AuthenticationError("Demo session has ended")
        return AuthenticatedUser(id=str(claims["sub"]), email=None, aal="aal2", issued_at=int(claims["iat"]))
