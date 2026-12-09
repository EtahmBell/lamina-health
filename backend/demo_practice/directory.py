"""A synthetic physician directory for the hosted demo: stands in for NPPES, so the demo never shows or
claims a real clinician. Answers only for 98xxxxxxxx NPIs (real NPIs begin with 1 or 2): the fictional
colleagues in content.py, and each demo practice's own Lucy (registered when her practice is seeded)."""

from __future__ import annotations

from threading import RLock

from .content import CLINICIANS, LUCY, Clinician

_lucy_npis: set[str] = set()
_lock = RLock()


def register_lucy(npi: str) -> None:
    with _lock:
        _lucy_npis.add(npi)


def _record(clinician: Clinician, npi: str) -> dict:
    return {
        "number": npi, "enumeration_type": "NPI-1",
        "basic": {"first_name": clinician.first.upper(), "last_name": clinician.last.upper(),
                  "credential": "M.D. (Fictional)", "status": "A", "enumeration_date": "2012-01-01",
                  "last_updated": "2026-01-01"},
        "taxonomies": [{"code": clinician.taxonomy, "desc": clinician.specialty, "primary": True, "state": "CA"}],
        "addresses": [{"address_purpose": "LOCATION", "address_1": "200 Example Avenue", "city": clinician.city.upper(),
                       "state": "CA", "postal_code": "946120000", "telephone_number": "555-010-2400"}],
    }


class SyntheticDirectory:
    """The NPPES transport interface (fetch_record / search) over fictional records only."""

    def fetch_record(self, npi: str) -> dict | None:
        if not npi.startswith("98"):
            return None
        for clinician in CLINICIANS.values():
            if clinician.npi == npi:
                return _record(clinician, npi)
        with _lock:
            known = npi in _lucy_npis
        return _record(LUCY, npi) if known else None

    def search(self, query: str, specialty: str, location: str, limit: int) -> tuple[list[dict], int]:
        del specialty, location
        wanted = query.casefold().split()
        hits = [_record(c, c.npi) for c in CLINICIANS.values()
                if all(word in f"{c.first} {c.last}".casefold() for word in wanted)]
        return hits[:limit], len(hits)


def resolver():
    from backend.provider_network.identity import NppesIdentityResolver

    return NppesIdentityResolver(SyntheticDirectory(), cache_seconds=0)
