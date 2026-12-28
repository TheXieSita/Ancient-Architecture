"""Exact, bounded search over the public teaching scenario, only after investigation.

This module never writes a session. The scenario describes six actions; each
advances the state, and the two timber treatments are mutually exclusive.
"""
from __future__ import annotations
from collections import defaultdict
from copy import deepcopy

from . import engine


def _paths(state, trail=()):
    if engine.acceptance(state)['passed']:
        yield state, trail
        return
    if len(trail)>=len(engine.ACTIONS):
        return
    for key in engine.ACTIONS:
        if key not in trail and not engine.reasons(state, key):
            later, _ = engine.execute(state, key)
            yield from _paths(later, trail+(key,))


def dominates(a, b):
    """Spend no more, finish no later, retain no fewer original parts, avoid added damage."""
    left=(a['spent'],a['day'],-a['retained'],a['rain_damage'])
    right=(b['spent'],b['day'],-b['retained'],b['rain_damage'])
    return left!=right and all(x<=y for x,y in zip(left,right,strict=True))


def routes(state):
    """Return complete alternatives only. Never simulate the private survey to decide an earlier step."""
    if not state['surveyed'] or 'e-survey' not in state['evidence_ids']:
        return {'status':'pending'}
    if engine.acceptance(state)['passed']:
        return {'status':'finished'}
    # Isolate the reserve as a single monotone constraint. It changes no action
    # effects or prices. Nothing from the relaxed run is offered for execution.
    start=deepcopy(state)
    start['reserve']=0
    grouped=defaultdict(list)
    for end, sequence in _paths(start):
        metrics=(end['spent'],end['day'],engine.acceptance(end)['retained'],end['rain_damage'])
        grouped[metrics].append(sequence)
    cap=engine.SCENARIO['budget']
    if not grouped:
        return {'status':'blocked','feasible':0,'outcomes':0,'gap':None,'options':[]}
    gap=min(k[0] for k in grouped)+state['reserve']-cap
    if gap>0:
        return {'status':'blocked','feasible':0,'outcomes':0,'gap':gap,'options':[]}
    pool=[]
    for (spent,day,retained,rain_damage), paths in sorted(grouped.items()):
        if spent+state['reserve']>cap:
            continue
        # A deterministic representative of each equal outcome. Re-run it on
        # the real state with its full reserve through the public checker.
        ids=list(min(paths,key=lambda row:(len(row),row)))
        check=engine.preview(state,ids)
        if not (check['legal'] and not check['unknowns'] and check['acceptance'] and check['acceptance']['passed']
                and check['end_day']==day and check['remaining']==cap-spent
                and check['acceptance']['retained']==retained):
            raise engine.RuleError('推演和方案核对结果不一致，已停止推荐。')
        pool.append(dict(spent=spent,day=day,retained=retained,rain_damage=rain_damage,
                         count=len(paths),actions=ids,available=cap-spent-state['reserve']))
    front=[p for p in pool if not any(dominates(q,p) for q in pool)]
    return {'status':'ready','feasible':sum(p['count'] for p in pool),'outcomes':len(pool),
            'options':sorted(front,key=lambda p:(-p['retained'],p['spent'],p['day']))}


def compare_plan(state,ids,space=None):
    """A plan can be legal to start while still failing to complete the task."""
    if engine.acceptance(state)['passed']:
        return {'result':'finished'}
    preview=engine.preview(state,ids)
    if not preview['legal']:
        return {'result':'invalid','problems':preview['errors']}
    if preview['unknowns'] or not state['surveyed'] or 'e-survey' not in state['evidence_ids']:
        return {'result':'pending'}
    acceptance=preview['acceptance']
    if not acceptance or not acceptance['passed']:
        return {'result':'incomplete','missing':[
            c['label'] for c in (acceptance or {}).get('checks',[]) if not c['passed']]}
    space=space or routes(state)
    end=deepcopy(state)
    for key in ids:
        end,_=engine.execute(end,key)
    trial={'spent':end['spent'],'day':end['day'],'rain_damage':end['rain_damage'],
           'retained':acceptance['retained']}
    alternatives=[p for p in space.get('options',[]) if dominates(p,trial)]
    if not alternatives:
        return {'result':'frontier'}
    stronger=alternatives[0]
    return {'result':'alternative','actions':stronger['actions'],
            'savings':end['spent']-stronger['spent'],'days':end['day']-stronger['day'],
            'extra':stronger['retained']-acceptance['retained']}
