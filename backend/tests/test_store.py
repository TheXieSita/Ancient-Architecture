import pytest
from concurrent.futures import ThreadPoolExecutor
from backend import store
from backend.engine import RuleError

@pytest.fixture(autouse=True)
def db(tmp_path,monkeypatch):
    monkeypatch.setattr(store,"DB",tmp_path/"test.db")

def test_idempotency_concurrent():
    s=store.create()
    def act(_): return store.mutate(s["id"],"same-key",0,"action",{"action_id":"roof"})
    with ThreadPoolExecutor(max_workers=4) as pool: results=list(pool.map(act,range(4)))
    assert all(r==results[0] for r in results)
    assert store.get(s["id"])["state"]["spent"]==55000
    with pytest.raises(RuleError): store.mutate(s["id"],"same-key",0,"action",{"action_id":"survey"})

def test_branch_isolation_and_replay():
    s=store.create(); original=s
    s=store.mutate(s["id"],"request-1",0,"action",{"action_id":"roof"})
    branch=store.create(s["id"],0)
    branch=store.mutate(branch["id"],"request-2",0,"action",{"action_id":"protect"})
    assert store.get(s["id"])["state"]["spent"]==55000
    assert branch["state"]["spent"]==10000
    assert original["initial_state"]==branch["initial_state"]
    assert s["records"][0]["state"]==s["state"]

def test_stale_rejected_and_paused():
    s=store.create()
    store.mutate(s["id"],"pause-key",0,"pause",{"paused":True})
    with pytest.raises(RuleError): store.mutate(s["id"],"action-key",0,"action",{"action_id":"roof"})
    with pytest.raises(RuleError): store.mutate(s["id"],"action-key",1,"action",{"action_id":"roof"})

