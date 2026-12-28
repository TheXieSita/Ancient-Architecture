import type {Alignment,correspondence} from './featureAlignment.js';

export function crossView(mapping:ReturnType<typeof correspondence>,relative:number[],
  local:ImageData,search:ImageData,model:object):Alignment;
