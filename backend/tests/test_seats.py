from concurrent.futures import ThreadPoolExecutor
import threading

import pytest


def seat_id(client, flight_id: int, seat_number: str) -> int:
    seats = client.get(f"/api/flights/{flight_id}/seats").json()
    return next(s["id"] for s in seats if s["seat_number"] == seat_number)


def seat_status(client, flight_id: int, seat_number: str) -> str:
    seats = client.get(f"/api/flights/{flight_id}/seats").json()
    return next(s["status"] for s in seats if s["seat_number"] == seat_number)


@pytest.mark.usefixtures("fresh_db")
def test_lock_and_release_flow(client):
    sid = seat_id(client, 1, "3C")

    locked = client.post(f"/api/seats/{sid}/lock", json={"session_id": "user-a"})
    assert locked.status_code == 200
    assert locked.json()["seat_id"] == sid and locked.json()["locked_until"]
    assert seat_status(client, 1, "3C") == "LOCKED"
    available_after_lock = client.get("/api/flights/1").json()["available_seats"]
    assert available_after_lock == 34

    other = client.post(f"/api/seats/{sid}/lock", json={"session_id": "user-b"})
    assert other.status_code == 409
    assert other.json()["detail"]["code"] == "LOCKED_BY_ANOTHER_USER"

    again = client.post(f"/api/seats/{sid}/lock", json={"session_id": "user-a"})
    assert again.status_code == 200, "aynı oturum kendi kilidini uzatabilmeli"

    not_owner = client.delete(f"/api/seats/{sid}/lock", params={"session_id": "user-b"})
    assert not_owner.status_code == 409
    assert not_owner.json()["detail"]["code"] == "LOCK_NOT_OWNED"

    released = client.delete(f"/api/seats/{sid}/lock", params={"session_id": "user-a"})
    assert released.status_code == 200
    assert seat_status(client, 1, "3C") == "AVAILABLE"


@pytest.mark.usefixtures("fresh_db")
def test_optimistic_lock_rejects_stale_version(client):
    seats = client.get("/api/flights/2/seats").json()
    seat = next(s for s in seats if s["seat_number"] == "4D")

    first = client.post(f"/api/seats/{seat['id']}/lock", json={"session_id": "user-a", "expected_version": seat["version"]})
    assert first.status_code == 200
    assert first.json()["version"] == seat["version"] + 1

    client.delete(f"/api/seats/{seat['id']}/lock", params={"session_id": "user-a"})
    stale = client.post(f"/api/seats/{seat['id']}/lock", json={"session_id": "user-b", "expected_version": seat["version"]})
    assert stale.status_code == 409
    assert stale.json()["detail"]["code"] == "VERSION_MISMATCH_RACE_CONDITION"


@pytest.mark.usefixtures("fresh_db")
def test_lock_errors(client):
    booked = client.post(f"/api/seats/{seat_id(client, 1, '1A')}/lock", json={"session_id": "user-a"})
    assert booked.status_code == 409
    assert booked.json()["detail"]["code"] == "ALREADY_BOOKED"

    missing = client.post("/api/seats/999999/lock", json={"session_id": "user-a"})
    assert missing.status_code == 404
    assert missing.json()["detail"]["code"] == "SEAT_NOT_FOUND"
    assert client.delete("/api/seats/999999/lock", params={"session_id": "user-a"}).status_code == 404

    assert client.post("/api/seats/1/lock", json={"session_id": ""}).status_code == 422

    no_owner = client.post("/api/seats/1/lock", json={})
    assert no_owner.status_code == 422
    assert no_owner.json()["detail"]["code"] == "SESSION_REQUIRED"
    assert client.post("/api/seats/1/lock").json()["detail"]["code"] == "SESSION_REQUIRED"

    assert client.post("/api/seats/1/lock", json={"session_id": "   "}).json()["detail"]["code"] == "SESSION_REQUIRED"
    assert client.delete("/api/seats/1/lock", params={"session_id": "   "}).json()["detail"]["code"] == "SESSION_REQUIRED"

    fake_user = client.post("/api/seats/1/lock", json={"session_id": "user:1"})
    assert fake_user.status_code == 422
    assert fake_user.json()["detail"]["code"] == "INVALID_SESSION_ID"


@pytest.mark.usefixtures("fresh_db")
@pytest.mark.parametrize("use_version", [False, True], ids=["pessimistic", "optimistic"])
def test_only_one_of_concurrent_requests_wins(client, use_version):
    """10 kullanıcı aynı koltuğa aynı anda istek atar; yalnızca biri kazanmalı."""
    users = 10
    seat = next(s for s in client.get("/api/flights/3/seats").json() if s["seat_number"] == "5B")
    barrier = threading.Barrier(users)

    def attempt(i: int) -> int:
        body = {"session_id": f"user-{i}"}
        if use_version:
            body["expected_version"] = seat["version"]
        barrier.wait()
        return client.post(f"/api/seats/{seat['id']}/lock", json=body).status_code

    with ThreadPoolExecutor(max_workers=users) as pool:
        codes = list(pool.map(attempt, range(users)))

    assert codes.count(200) == 1
    assert codes.count(409) == users - 1


@pytest.mark.usefixtures("fresh_db")
def test_logged_in_lock_belongs_to_user(client, ahmet):
    sid = seat_id(client, 1, "4A")

    locked = client.post(f"/api/seats/{sid}/lock", json={"session_id": "ignored"}, headers=ahmet)
    assert locked.status_code == 200
    assert locked.json()["session_id"] == "user:1"

    # Anonim bir oturum, kullanıcının kilidini bırakamaz
    assert client.delete(f"/api/seats/{sid}/lock", params={"session_id": "ignored"}).status_code == 409
    released = client.delete(f"/api/seats/{sid}/lock", headers=ahmet)
    assert released.status_code == 200


def test_invalid_token_is_rejected_on_lock(client):
    response = client.post("/api/seats/1/lock", json={"session_id": "x"}, headers={"Authorization": "Bearer bozuk"})
    assert response.status_code == 401
    assert response.json()["detail"]["code"] == "INVALID_TOKEN"


@pytest.mark.usefixtures("fresh_db")
def test_pre_login_lock_can_be_released_after_login(client, ahmet):
    """Giriş yapmadan seçilen koltuk, giriş yaptıktan sonra da bırakılabilmeli."""
    sid = seat_id(client, 2, "3A")
    assert client.post(f"/api/seats/{sid}/lock", json={"session_id": "anonim-abc"}).status_code == 200

    released = client.delete(f"/api/seats/{sid}/lock", params={"session_id": "anonim-abc"}, headers=ahmet)
    assert released.status_code == 200
    assert seat_status(client, 2, "3A") == "AVAILABLE"


@pytest.mark.usefixtures("fresh_db")
def test_pre_login_lock_is_transferred_to_user(client, ahmet):
    """Giriş sonrası aynı koltuğa tekrar tıklanınca kilit kullanıcıya devredilmeli (409 değil)."""
    sid = seat_id(client, 2, "3B")
    assert client.post(f"/api/seats/{sid}/lock", json={"session_id": "anonim-abc"}).status_code == 200

    claimed = client.post(f"/api/seats/{sid}/lock", json={"session_id": "anonim-abc"}, headers=ahmet)
    assert claimed.status_code == 200, claimed.text
    assert claimed.json()["session_id"] == "user:1"

    # Artık kullanıcıya ait: anonim oturum bırakamaz, kullanıcı tokenla bırakabilir
    assert client.delete(f"/api/seats/{sid}/lock", params={"session_id": "anonim-abc"}).status_code == 409
    assert client.delete(f"/api/seats/{sid}/lock", headers=ahmet).status_code == 200


@pytest.mark.usefixtures("fresh_db")
def test_other_users_anonymous_lock_cannot_be_taken(client, ahmet):
    sid = seat_id(client, 2, "3C")
    client.post(f"/api/seats/{sid}/lock", json={"session_id": "baskasinin-oturumu"})

    response = client.post(f"/api/seats/{sid}/lock", json={"session_id": "benim-oturumum"}, headers=ahmet)
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "LOCKED_BY_ANOTHER_USER"
    assert client.delete(f"/api/seats/{sid}/lock", params={"session_id": "benim-oturumum"}, headers=ahmet).status_code == 409


@pytest.mark.usefixtures("fresh_db")
def test_seat_map_marks_my_locks(client, ahmet, admin):
    mine_user = seat_id(client, 1, "3A")
    mine_anon = seat_id(client, 1, "3B")
    other = seat_id(client, 1, "3C")
    client.post(f"/api/seats/{mine_user}/lock", json={}, headers=ahmet)
    client.post(f"/api/seats/{mine_anon}/lock", json={"session_id": "anonim-abc"})
    client.post(f"/api/seats/{other}/lock", json={}, headers=admin)

    def view(**kwargs):
        seats = client.get("/api/flights/1/seats", **kwargs).json()
        return {s["seat_number"]: (s["status"], s["locked_by_me"], s["locked_until"] is not None) for s in seats}

    as_ahmet = view(headers=ahmet)
    assert as_ahmet["3A"] == ("LOCKED", True, True)
    assert as_ahmet["3B"] == ("LOCKED", False, False)
    assert as_ahmet["3C"] == ("LOCKED", False, False)

    as_anon = view(params={"session_id": "anonim-abc"})
    assert as_anon["3A"] == ("LOCKED", False, False)
    assert as_anon["3B"] == ("LOCKED", True, True)

    both = view(params={"session_id": "anonim-abc"}, headers=ahmet)
    assert both["3A"][1] and both["3B"][1] and not both["3C"][1]

    assert not any(mine for _, mine, _ in view().values())


@pytest.mark.usefixtures("fresh_db")
def test_pre_login_lock_transfer_respects_seat_limit(client, ahmet):
    """Kullanıcının bu uçuşta zaten azami sayıda kilidi varsa giriş öncesi kilit devralınamamalı."""
    from backend.services import lock_manager

    limit = lock_manager.config.max_seats_per_session
    seats = client.get("/api/flights/2/seats").json()
    available = [s["id"] for s in seats if s["status"] == "AVAILABLE"]
    for sid in available[:limit]:
        assert client.post(f"/api/seats/{sid}/lock", json={}, headers=ahmet).status_code == 200

    extra = available[limit]
    assert client.post(f"/api/seats/{extra}/lock", json={"session_id": "anonim-abc"}).status_code == 200

    response = client.post(f"/api/seats/{extra}/lock", json={"session_id": "anonim-abc"}, headers=ahmet)
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "MAX_LOCK_LIMIT_REACHED"

    # Kilit anonim oturumda kalmalı; anonim oturum hâlâ bırakabilmeli
    assert client.delete(f"/api/seats/{extra}/lock", params={"session_id": "anonim-abc"}).status_code == 200
