import {useLayoutEffect, useSyncExternalStore} from 'react';
import {routeSection, type Section} from '../../lib/router';
import type {TrialContext} from '../tingyu/reserveTrial';

export type Command = {label: string; match: RegExp; run: () => void; result: string; confirm?: boolean};
export type LedgerRef = {session:string; revision:number; trial?:TrialContext};
type Scene = {
  section: Section; status: string; commands: Command[]; draft?:boolean;
  ledger?: LedgerRef & {steps:number; passed:boolean; receipt:string};
  readFacts?:(query:string,previous?:TrialContext)=>({text:string;trial:boolean}&TrialContext)|undefined;
};
const listeners = new Set<() => void>();
let current: Scene | undefined;
function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {listeners.delete(fn);};
}

// Each page owns its capabilities. Unmounting it also drops every captured action.
export function useAssistantScene(scene?: Scene) {
  useLayoutEffect(() => {
    if (!scene) return;
    current = scene;
    listeners.forEach(fn => fn());
    return () => {
      if (current !== scene) return;
      current = undefined;
      listeners.forEach(fn => fn());
    };
  });
}

export function readScene() {
  return current?.section === routeSection() ? current : undefined;
}

export function useScene() {
  return useSyncExternalStore(subscribe, readScene);
}
