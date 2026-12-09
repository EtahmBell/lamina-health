from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from backend.api.consult import router as consult_router
from backend.api.engagement import router as engagement_router
from backend.api.eval_harness import router as eval_harness_router
from backend.api.physician_onboarding import internal_router as pilot_admin_router
from backend.api.physician_onboarding import router as physician_onboarding_router
from backend.api.physician_sandbox import router as physician_sandbox_router
from backend.api.referral_preferences import router as referral_preferences_router
from backend.api.referrals import router as referrals_router
from backend.api.specialist import router as specialist_router
from backend.api.workspace import router as workspace_router
from backend.demo_workspace import configured_cors_origins
from backend.pilot.api import internal_access_router as pilot_access_router
from backend.pilot.api import internal_router as pilot_metrics_router
from backend.pilot.api import router as pilot_practice_router
from backend.pilot.mode import ProductMode, product_mode
from backend.pilot.public_api import router as pilot_public_router
from backend.provider_network import router as provider_network_router

# Synthetic demo surface: anonymous Lucy/Chen/Iain workspaces, fixture patients,
# Consult Network, the controlled synthetic roster, and the demo eval harness.
DEMO_ROUTERS = (
    consult_router,
    workspace_router,
    specialist_router,
    engagement_router,
    provider_network_router,
    physician_onboarding_router,
    physician_sandbox_router,
    pilot_admin_router,
    referrals_router,
    referral_preferences_router,
    eval_harness_router,
)
# Real pilot surface: authenticated onboarding, the internal approval gate, and
# practice-scoped pilot routes. Nothing here can resolve a demo persona or patient.
PILOT_ROUTERS = (
    physician_onboarding_router,
    pilot_admin_router,
    pilot_practice_router,
    pilot_metrics_router,
    pilot_access_router,
    pilot_public_router,
)


def create_app(mode: str | None = None) -> FastAPI:
    from backend.profiles import assert_profile_ready

    assert_profile_ready()  # production refuses to start with an unsafe configuration
    resolved: ProductMode = product_mode(mode)
    if resolved == "pilot":
        # Sender access tokens travel in /api/public/r/<token> paths: keep them out of logs.
        from backend.pilot.log_redaction import install_sender_token_log_redaction

        install_sender_token_log_redaction()
    demo_sweeper = None  # demo v2 (hosted synthetic deployment): per-visitor demo practices

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        if resolved == "pilot":
            # Apply every additive pilot migration at startup (fail loudly), not on first use.
            from backend.pilot.api import get_pilot_services

            get_pilot_services()
            from backend.profiles import current_profile

            if current_profile() == "production":
                # The document bucket must be private and SSE-KMS encrypted, checked at every start.
                from backend.pilot.documents import document_storage_from_environment

                problems = getattr(document_storage_from_environment(), "verify", lambda: ["not S3"])()
                if problems:
                    raise RuntimeError("Refusing to start: document storage " + "; ".join(problems))
        if demo_sweeper is not None:
            demo_sweeper.start()  # after every startup check: deletes expired demo practices, keeps a few ready
        yield
        if demo_sweeper is not None:
            demo_sweeper.stop()

    application = FastAPI(
        title="Lamina Consult Network" if resolved == "demo" else "Lamina Pilot", version="0.1.0",
        lifespan=lifespan,
    )
    application.state.product_mode = resolved
    application.add_middleware(
        CORSMiddleware,
        allow_origins=configured_cors_origins(),
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=[
            "Accept",
            "Authorization",
            "Content-Type",
            "X-Filename",
            "X-Lamina-Workspace-Bootstrap",
            # Pilot: a trusted browser's proof ("Trust this computer for 12 hours"; backend/pilot/accounts.py).
            "X-Lamina-Browser-Proof",
        ],
        # The synthetic demo says when its AI limits were reached (backend/demo_model_budget.py).
        expose_headers=["X-Lamina-AI-Limited"],
    )
    from backend.profiles import is_synthetic_deployment as _synthetic

    if _synthetic():
        from backend.config import environment as _environment
        from backend.demo_model_budget import DemoCallerMiddleware
        from backend.demo_workspace import DEFAULT_COOKIE_NAME

        application.add_middleware(DemoCallerMiddleware,
                                   cookie_name=_environment.get("LAMINA_DEMO_COOKIE_NAME", DEFAULT_COOKIE_NAME))
    if resolved == "pilot":
        # Pilot only (the demo shares the onboarding and approval routers and is unchanged):
        # onboarding needs MFA and is closed to staff accounts; operator routes need MFA.
        from fastapi import Depends

        from backend.pilot.api import require_onboarding_user, require_pilot_user

        guarded = {
            id(physician_onboarding_router): [Depends(require_onboarding_user)],
            id(pilot_admin_router): [Depends(require_pilot_user)],
        }
        from backend.demo_practice import config as demo_config

        if demo_config.enabled():
            # Demo v2 (LAMINA_PROFILE=demo only; backend/profiles.py refuses the setting elsewhere): the
            # demo session route and token, and no file uploads into a demo practice.
            from backend.demo_practice.api import refuse_uploads
            from backend.demo_practice.install import install_demo_sessions

            demo_sweeper = install_demo_sessions(application)
            guarded[id(pilot_practice_router)] = [Depends(refuse_uploads)]
        for router in PILOT_ROUTERS:
            application.include_router(router, dependencies=guarded.get(id(router), []))
    else:
        for router in DEMO_ROUTERS:
            application.include_router(router)

    from backend.profiles import is_synthetic_deployment

    # The hosted synthetic deployment (LAMINA_PROFILE=demo) says so, for the "no PHI" banner.
    synthetic_deployment = {"deployment": "synthetic"} if is_synthetic_deployment() else {}

    @application.get("/health")
    def health() -> dict[str, str]:
        if resolved == "demo":
            return {"status": "ok", "data_mode": "synthetic", **synthetic_deployment}  # Unchanged demo contract.
        return {"status": "ok", "data_mode": "pilot", "product_mode": "pilot", **synthetic_deployment}

    return application


app = create_app()
