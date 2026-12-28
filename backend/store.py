"""SQLite 单事务写入，持久化幂等结果与可回放快照。"""
from contextlib import contextmanager
import json
from .settings import settings, visitor_file
import sqlite3
from pathlib import Path
from uuid import uuid4
from .engine import initial, execute, visible, SCENARIO, RuleError

DB = Path(settings().get("GAME_DB") or Path(__file__).parent / "game.db")

@contextmanager
def connect():
    visitor = visitor_file.get()
    conn=sqlite3.connect(visitor.with_suffix(".sqlite3") if visitor else DB, timeout=10)
    if visitor:
        conn.execute("PRAGMA max_page_count=65536")  # 约 256 MiB，默认 4 KiB 页
    conn.execute("CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, payload TEXT NOT NULL)")
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, payload TEXT NOT NULL)")
    conn.execute("CREATE TABLE IF NOT EXISTS requests (sid TEXT, key TEXT, fingerprint TEXT, result TEXT, PRIMARY KEY(sid,key))")
    conn.commit()
    try:
        with conn:
            yield conn
    finally:
        conn.close()

def dump(data):
    return json.dumps(data,ensure_ascii=False,separators=(",",":"))

def read(conn,sid):
    row=conn.execute("SELECT payload FROM sessions WHERE id=?",(sid,)).fetchone()
    if not row: raise RuleError("会话不存在")
    session=json.loads(row[0])
    if session["scenario_version"]!=SCENARIO["version"]:
        raise RuleError("场景版本不匹配，不能用新规则继续旧会话")
    return session

def save(conn,session):
    conn.execute("INSERT OR REPLACE INTO sessions VALUES (?,?)",(session["id"],dump(session)))

def create(parent=None,index=None):
    with connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        s={"id":uuid4().hex,"scenario_version":SCENARIO["version"],"initial_state":initial(),
           "state":initial(),"records":[],"consultations":[],"paused":False,"parent":None}
        if parent:
            old=read(conn,parent)
            if not isinstance(index,int) or index < 0 or index > len(old["records"]):
                raise RuleError("无效分支位置")
            s.update(parent=parent,branch_at=index,initial_state=old["initial_state"],
                     state=old["records"][index-1]["state"] if index else old["initial_state"],
                     records=old["records"][:index],
                     consultations=[c for c in old["consultations"] if c.get("record_index",0)<=index])
        save(conn,s)
        return s

def get(sid):
    with connect() as conn: return read(conn,sid)

def list_sessions():
    with connect() as conn:
        rows=conn.execute("SELECT payload FROM sessions ORDER BY rowid DESC LIMIT 50").fetchall()
        return [{"id":s["id"],"day":s["state"]["day"],"spent":s["state"]["spent"],"parent":s["parent"]}
                for s in (json.loads(r[0]) for r in rows)]

def mutate(sid,key,revision,kind,data):
    fingerprint=dump({"kind":kind,"data":data,"revision":revision})
    with connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        row=conn.execute("SELECT fingerprint,result FROM requests WHERE sid=? AND key=?",(sid,key)).fetchone()
        if row:
            if row[0]!=fingerprint: raise RuleError("同一请求标识不能用于不同操作")
            return json.loads(row[1])
        session=read(conn,sid); s=session["state"]
        if s["revision"]!=revision: raise RuleError("局面已更新，请刷新后重新确认")
        if kind=="action":
            if session["paused"]: raise RuleError("已暂停，请先继续")
            new,record=execute(s,data["action_id"])
            session["state"]=new
        elif kind=="constraint":
            reserve=data["reserve"]
            if not isinstance(reserve,int) or not 0<=reserve<=SCENARIO["budget"]-s["spent"]:
                raise RuleError("应急预算超出剩余资金，约束无法满足")
            s["reserve"]=reserve; s["revision"]+=1
            record={"name":"更新应急预算","reserve":reserve,"cost":0,"days":0,"events":[]}
        elif kind=="pause":
            session["paused"]=data["paused"]; s["revision"]+=1
            record={"name":"暂停" if data["paused"] else "继续","cost":0,"days":0,"events":[]}
        else: raise RuleError("未知操作")
        if len(session["records"]) >= 256:
            raise RuleError("单个教学档案的操作已达上限，请新建档案。")
        record.update(kind=kind,state=session["state"],index=len(session["records"])+1)
        session["records"].append(record)
        save(conn,session)
        conn.execute("INSERT INTO requests VALUES (?,?,?,?)",(sid,key,fingerprint,dump(session)))
        return session

def append_consultation(sid,consultation):
    with connect() as conn:
        conn.execute("BEGIN IMMEDIATE")
        s=read(conn,sid)
        if consultation.get("id") and any(c.get("id")==consultation["id"] for c in s["consultations"]):
            return
        consultation.setdefault("record_index",len(s["records"]))
        s["consultations"].append(consultation)
        save(conn,s)

def public_session(session):
    return {**session,"state":visible(session["state"])}

