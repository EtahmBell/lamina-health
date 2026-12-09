"""Demo v2: delete expired demo practices and top the ready pool back up. For a Railway cron job; the API
also does this every LAMINA_DEMO_SWEEP_SECONDS in the background, so the job is a safety net.

    python -m scripts.demo_cleanup              # purge expired + top up the pool
    python -m scripts.demo_cleanup --purge-only

Runs only where demo sessions are enabled (LAMINA_PROFILE=demo, LAMINA_PRODUCT_MODE=pilot,
LAMINA_DEMO_SESSIONS=true) and the configuration passes the demo profile's checks. Prints counts only.
"""

from __future__ import annotations

import sys


def main(argv: list[str]) -> int:
    from backend.demo_practice import config
    from backend.profiles import assert_profile_ready

    if not config.enabled():
        print("Refusing: demo sessions are not enabled here (LAMINA_PROFILE=demo, LAMINA_PRODUCT_MODE=pilot, "
              "LAMINA_DEMO_SESSIONS=true).")
        return 2
    assert_profile_ready()
    from backend.demo_practice import directory, timeshift
    from backend.demo_practice.sessions import DemoSessions
    from backend.demo_practice.store import DemoPracticeStore
    from backend.pilot.api import get_pilot_services

    timeshift.install()
    from backend.api import physician_onboarding
    from backend.physician_onboarding import PhysicianOnboardingService

    physician_onboarding.onboarding_service = PhysicianOnboardingService(
        physician_onboarding.onboarding_service.store, directory.resolver(), search_transport=directory.SyntheticDirectory())
    services = get_pilot_services()
    store = DemoPracticeStore(services.store)
    sessions = DemoSessions(services, store)
    if "--purge-only" in argv:
        purged = 0
        while ids := store.expired_ids():
            done = store.purge(ids)
            purged += done
            if not done:
                break
        print(f"demo cleanup: purged {purged}; {store.counts()}")
        return 0
    result = sessions.sweep()
    print(f"demo cleanup: purged {result['purged']}, seeded {result['seeded']}; {store.counts()}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
