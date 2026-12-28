"""Materialise only the reachable, public teaching screens. No server or personal session."""
from __future__ import annotations
import json
from pathlib import Path
import sys
ROOT=Path(__file__).resolve().parents[1]
sys.path.insert(0,str(ROOT))
from backend import engine,plan_search


def key(state):
    return '/'.join(state['done']) or 'opening'


def materialise():
    pages={}

    def follow(state,last):
        passing=engine.acceptance(state)['passed']
        actions=engine.action_catalog(state)
        page=pages[key(state)]={'state':engine.visible(state),'actions':actions,'last':last}
        if passing:
            page['routes']=[[0,plan_search.routes(state)]]
            return {engine.SCENARIO['budget']-state['spent']}
        limits=set()
        for action in actions:
            if action['legal']:
                updated,receipt=engine.execute(state,action['id'])
                limits.update(follow(updated,{k:receipt[k] for k in ('name','cost','days','events','impact')}))
        # All prices are nonnegative, so a path that fits the final reserve
        # also satisfies it at each intermediate step. Feasibility changes at
        # these exact integer boundaries. Re-use an interval only for that case.
        page['routes']=[]
        if not state['surveyed']:
            page['routes'].append([0,plan_search.routes(state)])
        else:
            high=engine.SCENARIO['budget']-state['spent']
            for start in sorted({0}|{n+1 for n in limits if n<high}):
                check=plan_search.routes({**state,'reserve':start})
                page['routes'].append([start,check])
            page['presets']=[
                dict(name=p['title'],cost=p['preview']['cost'],remaining=p['preview']['remaining'],
                     legal=p['preview']['legal'],days=p['preview']['days'],actions=p['preview']['action_ids'])
                for p in engine.plans(state)]
        return limits

    follow(engine.initial(),None)
    for id,p in pages.items():
        state=p['state']
        if not state['surveyed']:
            assert p['routes']==[[0,{'status':'pending'}]] and 'presets' not in p
            assert 'e-survey' not in json.dumps(p,ensure_ascii=False)
        for start,check in p['routes']:
            if check['status']=='ready':
                assert all(o['available']==state['budget']-o['spent']-start for o in check['options'])
        assert key(state)==id
    return pages


if __name__=='__main__':
    print(json.dumps(materialise(),ensure_ascii=False,separators=(',',':')))
