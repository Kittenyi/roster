import { expect, it } from 'vitest'
import { makeTask } from '@/core/vault'
import { readDraft } from '@/core/parse'
import { merge } from '@/core/cloud'

const make = (s:string)=>makeTask(readDraft(s),'main',new Date(),'2026-12-27')!
it('preserves simultaneous additions and propagates permanent removal',()=>{
  const a=make('A'), b=make('B'), c=make('C')
  expect(merge([a],[b],[a,c])).toEqual([b,c])
  expect(merge([a],[a],[])).toEqual([])
})
it('combines a title change and a remote completion',()=>{
  const a=make('A')
  const done={...a,bucket:'done' as const,trail:{...a.trail,done:'2026-12-27T11:00:00Z'}}
  const result=merge([a],[{...a,text:'B'}],[done])[0]
  expect(result.text).toBe('B')
  expect(result.bucket).toBe('done')
  expect(result.trail.done).toBe(done.trail.done)
})
it('detects undo and rank changes even without a revision bump',()=>{
  const a=make('A')
  expect(merge([a],[{...a,rank:3}],[a])[0].rank).toBe(3)
  expect(merge([a],[a],[{...a,text:'B',rev:1}])[0].text).toBe('B')
})
