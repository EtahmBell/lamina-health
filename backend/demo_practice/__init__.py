"""Demo v2 (hosted synthetic deployment only): per-visitor copies of a synthetic specialist practice in
the pilot UI. See docs/DEMO_V2.md.

This package sits OUTSIDE `backend/pilot/`: it uses the pilot's services to build a synthetic practice,
and the pilot never imports it. It is installed only when LAMINA_PROFILE=demo, LAMINA_PRODUCT_MODE=pilot
and LAMINA_DEMO_SESSIONS=true (backend/profiles.py refuses those settings under any other profile).
"""
