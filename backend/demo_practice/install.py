"""Wire demo sessions into the pilot app (create_app calls this only when config.enabled())."""

from __future__ import annotations

from typing import Any

from . import config, directory, timeshift
from .api import router
from .sessions import DemoSessions, Sweeper
from .store import DemoPracticeStore
from .tokens import DemoSessionVerifier


def install_demo_sessions(app: Any, services: Any | None = None) -> Sweeper:
    if not config.enabled():
        raise RuntimeError("Demo sessions run only with LAMINA_PROFILE=demo, LAMINA_PRODUCT_MODE=pilot and "
                           "LAMINA_DEMO_SESSIONS=true")
    secret = config.secret()
    timeshift.install()
    from backend.api import physician_onboarding
    from backend.auth import get_token_verifier
    from backend.physician_onboarding import PhysicianOnboardingService

    # No real directory on the demo: identity lookups and Network additions use fictional 98xxxxxxxx NPIs.
    current = physician_onboarding.onboarding_service
    physician_onboarding.onboarding_service = PhysicianOnboardingService(
        current.store, directory.resolver(), search_transport=directory.SyntheticDirectory())
    if services is None:
        from backend.pilot.api import get_pilot_services

        services = get_pilot_services()
    store = DemoPracticeStore(services.store)
    sessions = DemoSessions(services, store)
    app.state.demo_sessions = sessions
    app.include_router(router)
    primary = get_token_verifier()
    app.dependency_overrides[get_token_verifier] = lambda: DemoSessionVerifier(primary, secret, store.live)
    return Sweeper(sessions, config.sweep_seconds())
