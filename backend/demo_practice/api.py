"""The demo-only routes. Mounted only by `install` (LAMINA_PROFILE=demo + pilot + LAMINA_DEMO_SESSIONS)."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool

from .sessions import DemoSessions, DemoUnavailable

router = APIRouter(prefix="/api/demo", tags=["demo"])
UPLOAD_PATHS = ("/documents", "/intake/items")


def _sessions(request: Request) -> DemoSessions:
    return request.app.state.demo_sessions


@router.post("/session", status_code=201)
async def start_demo(request: Request, response: Response) -> dict:
    """A new demo practice for this visitor (no password, no two-step). A valid demo token in the
    Authorization header ("Start over") ends that visitor's current practice first."""
    from backend.demo_model_budget import client_ip

    response.headers["Cache-Control"] = "no-store"
    headers = {key.lower(): value for key, value in request.headers.items()}
    ip = client_ip(request.scope.get("client"), headers)
    auth = headers.get("authorization", "")
    previous = auth[7:].strip() if auth.casefold().startswith("bearer ") else None
    try:
        return await run_in_threadpool(_sessions(request).start, ip, previous)
    except DemoUnavailable as error:
        raise HTTPException(error.status_code, {"code": error.code, "message": error.message}) from error


def refuse_uploads(request: Request) -> None:
    """A dependency on the pilot practice routes (demo sessions only): visitors may not upload files to a
    demo practice. It holds synthetic packets only, and a public upload box invites real documents."""
    if request.method == "POST" and request.url.path.endswith(UPLOAD_PATHS):
        raise HTTPException(403, {"code": "demo_uploads_off",
                                  "message": "Uploads are turned off in the demo. It uses synthetic documents only."})
