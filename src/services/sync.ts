import { ref } from 'vue'
import { exchange, secret, erase } from '@/core/cloud'
import { useTodoStore } from '@/store/todo'
export const key=ref(localStorage.getItem('roster.key')||'')
export const status=ref(key.value?'等待同步':'仅保存在本机')
export const busy=ref(false)
export async function sync(create=false, recovery=''){
  if(busy.value || (!key.value&&!create&&!recovery))return
  const store=useTodoStore()
  if(!store.ready)return
  busy.value=true
  const next=key.value||recovery||secret()
  try{
    if(!key.value) localStorage.removeItem('roster.base')
    await exchange(next,{read:()=>store.vault.tasks,apply:store.applyCloud},create)
    localStorage.setItem('roster.key',next)
    key.value=next
    status.value='已同步 · '+new Date().toLocaleTimeString()
  }catch(e){status.value=e instanceof TypeError?'连接中断，稍后自动重试':String(e)}
  finally{busy.value=false}
}
export async function disconnect(remove:boolean){
  if(busy.value)return
  busy.value=true
  try{
    if(remove)await erase(key.value)
    key.value=''
    localStorage.removeItem('roster.key')
    localStorage.removeItem('roster.base')
    status.value='仅保存在本机'
  }catch(e){status.value=String(e)}finally{busy.value=false}
}
