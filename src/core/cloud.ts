import type { TaskRecord } from './schema'

export const site = 'https://roversea.one/roster/'
const hex = (bytes: Uint8Array) => Array.from(bytes, x => x.toString(16).padStart(2,'0')).join('')
export const secret = () => hex(crypto.getRandomValues(new Uint8Array(32)))
const encode = (s:string) => new TextEncoder().encode(s)
const digest = async (s:string) => new Uint8Array(await crypto.subtle.digest('SHA-256', encode(s)))
async function aes(key:string) {
  return crypto.subtle.importKey('raw',await digest('roster-data-v1:'+key),'AES-GCM',false,['encrypt','decrypt'])
}
async function seal(key:string, value:unknown) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const bytes = await crypto.subtle.encrypt({name:'AES-GCM',iv},await aes(key),encode(JSON.stringify(value)))
  const result = new Uint8Array(12+bytes.byteLength)
  result.set(iv); result.set(new Uint8Array(bytes),12)
  return result
}
async function open(key:string, res:Response) {
  const bytes = new Uint8Array(await res.arrayBuffer())
  const plaintext = await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},await aes(key),bytes.slice(12))
  return JSON.parse(new TextDecoder().decode(plaintext))
}
async function api(key:string, action:string, rev=0, value?:unknown) {
  if (!/^[a-f0-9]{64}$/.test(key)) throw Error('密钥格式不正确')
  const token = hex(await digest('roster-access-v1:'+key))
  const controller = new AbortController()
  const timer = setTimeout(()=>controller.abort(),15000)
  try {
    const res = await fetch(site+'api/'+action,{
      method:'POST',credentials:'omit',redirect:'error',signal:controller.signal,
      headers:{Authorization:'Bearer '+token,'If-Match':String(rev)},
      body:value===undefined ? undefined : await seal(key,value),
    })
    if (!res.ok) throw Error(({409:'另一台设备刚刚更新，稍后重试',413:'任务超过 2 MB，请先备份整理',404:'配对已失效，请重新扫码',507:'云端空间不足'} as Record<number,string>)[res.status] || '服务暂时不可用')
    return res
  } finally {clearTimeout(timer)}
}
export async function invite(key:string) {
  const code=secret()
  await api(code,'pair',0,key)
  return site+'#'+code
}
export async function claim(code:string):Promise<string> {
  return open(code,await api(code,'claim'))
}
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
export function merge(base:TaskRecord[],local:TaskRecord[],cloud:TaskRecord[]) {
  const [old,here,there]=[base,local,cloud].map(list=>new Map(list.map(t=>[t.id,t])))
  const output:TaskRecord[]=[]
  for(const id of new Set([...here.keys(),...there.keys()])){
    const b=old.get(id), l=here.get(id), r=there.get(id)
    let winner:TaskRecord|undefined
    if(same(b,l)) winner=r
    else if(same(b,r)||same(l,r)) winner=l
    else if(!l||!r) winner=l||r
    else {
      const newer=l.trail.touched>r.trail.touched?l:r
      winner={...newer}
      if(b){
        for(const k of Object.keys(b) as (keyof TaskRecord)[]){
          if(k==='trail'||k==='rev') continue
          if(same(l[k],b[k])) Object.assign(winner,{[k]:r[k]})
          else if(same(r[k],b[k])) Object.assign(winner,{[k]:l[k]})
        }
        const state=winner.bucket===l.bucket?l:r
        winner.trail={...state.trail,touched:newer.trail.touched}
        winner.rev=Math.max(l.rev,r.rev)+1
      }
    }
    if(winner) output.push(winner)
  }
  return output
}
export type Source={read:()=>TaskRecord[],apply:(tasks:TaskRecord[])=>Promise<void>}
// Keep the last decrypted response in memory. A revision hit avoids
// downloading a full vault on every background poll.
let cache: {key:string, version:number, tasks:TaskRecord[]}|undefined
function equalTasks(a:TaskRecord[],b:TaskRecord[]){
  const byId=new Map(b.map(t=>[t.id,t]))
  return a.length===b.length && a.every(t=>same(t,byId.get(t.id)))
}
export async function exchange(key:string, source:Source, fresh=false) {
  const cached=cache?.key===key?cache:undefined
  const res=await api(key,'read',cached?.version)
  const version=Number(res.headers.get('X-Version'))
  if(!version&&!fresh) throw Error('未找到云端数据，请检查恢复密钥')
  const remote:TaskRecord[]=res.status===204 && cached ? cached.tasks : version ? await open(key,res) : []
  if(!Array.isArray(remote))throw Error('同步格式不兼容')
  const before=JSON.stringify(source.read())
  const base=JSON.parse(localStorage.getItem('roster.base') || '[]')
  const tasks=merge(fresh?[]:base,JSON.parse(before),remote)
  let newVersion=version
  if(!version||!equalTasks(tasks,remote)){
    const stored=await api(key,'write',version,tasks)
    newVersion=Number(stored.headers.get('X-Version'))
  }
  cache={key,version:newVersion,tasks:JSON.parse(JSON.stringify(tasks))}
  if(before!==JSON.stringify(source.read()))throw Error('有新操作，正在等待下次同步')
  if(!equalTasks(tasks,source.read()))await source.apply(tasks)
  localStorage.setItem('roster.base',JSON.stringify(tasks))
}
export async function erase(key:string){
  const res=await api(key,'read')
  await api(key,'erase',Number(res.headers.get('X-Version')))
}
